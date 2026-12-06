// Full-size selfies (routes, storage), Save to Contacts (vCard) and People search and filters.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeOwnerToken } from "@/lib/auth";
import { contactPatchFromBody } from "@/lib/contactInput";
import { filterPeople, matchesSearch, sortPeople, type PeopleFilter } from "@/lib/people";
import { _setPhotoStore, isJpeg, jpegFromDataUrl, MemoryPhotoStore, photoPathFor } from "@/lib/photos";
import { _setStore } from "@/lib/store";
import { blankContact, MemoryStore } from "@/lib/store/memory";
import type { ContactWithRelations, PromiseItem } from "@/lib/types";
import { buildVCard, escapeVCard, findLinkedIn, foldLine, vcardFileName } from "@/lib/vcard";

// The smallest valid-looking JPEG header plus some bytes.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const JPEG_B64 = Buffer.from(JPEG).toString("base64");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function person(patch: Partial<ContactWithRelations> = {}): ContactWithRelations {
  return { ...blankContact({}), promises: [], notes: [], ...patch };
}

function promise(owner: "me" | "them", due: string | null, status: "open" | "done" = "open"): PromiseItem {
  return { id: Math.random().toString(36), contactId: "x", owner, text: "send the deck", dueHint: null, due, status, createdAt: "", doneAt: null };
}

// ---------------- vCard ----------------

describe("vCard", () => {
  const c = person({
    name: "Priya Raman",
    email: "priya@example.com",
    company: "Hearth, Inc; Labs",
    role: "Founder",
    eventName: "Claude hackathon",
    metAt: "2026-12-05T20:00:00.000Z",
    building: "voice agents for clinics",
    notes: [
      { id: "1", contactId: "x", kind: "note", text: "her linkedin.com/in/priya-raman/", createdAt: "" },
      { id: "2", contactId: "x", kind: "private", text: "linkedin.com/in/secret-person", createdAt: "" },
    ],
  });

  it("has the fields iPhone Contacts reads, escaped, with CRLF line ends", () => {
    const v = buildVCard(c, { photoJpegBase64: JPEG_B64, timeZone: "America/Los_Angeles" });
    expect(v.startsWith("BEGIN:VCARD\r\nVERSION:3.0\r\n")).toBe(true);
    expect(v.endsWith("END:VCARD\r\n")).toBe(true);
    expect(v).toContain("N:Raman;Priya;;;\r\n");
    expect(v).toContain("FN:Priya Raman\r\n");
    expect(v).toContain("ORG:Hearth\\, Inc\\; Labs\r\n");
    expect(v).toContain("TITLE:Founder\r\n");
    expect(v).toContain("EMAIL;TYPE=INTERNET:priya@example.com\r\n");
    expect(v).toContain("item1.URL:https://www.linkedin.com/in/priya-raman\r\n");
    expect(v.replace(/\r\n /g, "")).toContain("NOTE:Met at Claude hackathon on Dec 5\\, 2026. Building: voice agents for clinics.\r\n");
    expect(v).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${JPEG_B64}`);
    expect(v.replace(/\r\n/g, "")).not.toMatch(/\n/);
    expect(v).not.toContain("—");
  });

  it("never takes the LinkedIn link from a private note", () => {
    const onlyPrivate = person({ notes: [{ id: "2", contactId: "x", kind: "private", text: "linkedin.com/in/secret", createdAt: "" }] });
    expect(findLinkedIn(onlyPrivate)).toBeNull();
    expect(findLinkedIn(person({ transcript: "Find me at https://linkedin.com/in/theo-n" }))).toBe("https://www.linkedin.com/in/theo-n");
  });

  it("folds long lines at 75 octets without splitting a character, and unfolds back", () => {
    const long = "NOTE:" + "Привет мир ".repeat(20);
    const folded = foldLine(long);
    for (const line of folded.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    const photo = buildVCard(person({ name: "A B" }), { photoJpegBase64: "A".repeat(5000) });
    for (const line of photo.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });

  it("escapes and names files safely, and copes with a missing name", () => {
    expect(escapeVCard("a\\b,c;d\ne")).toBe("a\\\\b\\,c\\;d\\ne");
    expect(vcardFileName({ name: "Zoë O'Brien / CEO", email: null })).toBe("Zoë O Brien CEO.vcf");
    expect(vcardFileName({ name: null, email: null })).toBe("contact.vcf");
    const v = buildVCard(person({ email: "x@y.co" }));
    expect(v).toContain("FN:x@y.co\r\n");
    expect(v).not.toContain("PHOTO");
  });
});

// ---------------- People search and chips ----------------

describe("People search and filters", () => {
  const today = "2026-12-06T08:00:00.000Z";
  const maya = person({ name: "Maya Goldberg", company: "Hearthline", eventName: "Claude hackathon", topics: ["voice agents"], metAt: "2026-12-06T18:00:00.000Z", priority: 1, promises: [promise("me", "2026-12-09")] });
  const ethan = person({ name: "Ethan Brooks", company: "Northline Capital", eventName: "Supabase meetup", topics: ["EV infrastructure"], metAt: "2026-12-01T18:00:00.000Z", promises: [promise("me", "2026-12-07"), promise("them", null)] });
  const rosa = person({ name: "Rosa Álvarez", company: "ChargeHub", eventName: "claude hackathon ", topics: ["charging data"], metAt: "2026-12-06T19:00:00.000Z", promises: [promise("me", null, "done")] });
  const all = [maya, ethan, rosa];
  const f = (patch: Partial<PeopleFilter>): PeopleFilter => ({ q: "", chips: [], eventName: "Claude hackathon", todayStartIso: today, ...patch });

  it("searches name, company, event and topic, every word, accents ignored", () => {
    expect(matchesSearch(maya, "goldberg")).toBe(true);
    expect(matchesSearch(ethan, "northline")).toBe(true);
    expect(matchesSearch(ethan, "supabase")).toBe(true);
    expect(matchesSearch(rosa, "charging")).toBe(true);
    expect(matchesSearch(rosa, "alvarez")).toBe(true);
    expect(matchesSearch(maya, "voice hackathon")).toBe(true);
    expect(matchesSearch(maya, "voice supabase")).toBe(false);
  });

  it("chips combine: this event, I owe, today", () => {
    expect(filterPeople(all, f({ chips: ["event"] })).map((c) => c.name)).toEqual(["Maya Goldberg", "Rosa Álvarez"]);
    expect(filterPeople(all, f({ chips: ["owe"] })).map((c) => c.name)).toEqual(["Maya Goldberg", "Ethan Brooks"]);
    expect(filterPeople(all, f({ chips: ["event", "owe"] })).map((c) => c.name)).toEqual(["Maya Goldberg"]);
    expect(filterPeople(all, f({ chips: ["today"] })).map((c) => c.name)).toEqual(["Maya Goldberg", "Rosa Álvarez"]);
    expect(filterPeople(all, f({ chips: ["event"], eventName: null }))).toEqual([]);
  });

  it("with I owe on, the soonest due comes first", () => {
    expect(sortPeople(filterPeople(all, f({ chips: ["owe"] })), ["owe"]).map((c) => c.name)).toEqual(["Ethan Brooks", "Maya Goldberg"]);
    expect(sortPeople(all).map((c) => c.name)[0]).toBe("Maya Goldberg");
  });
});

// ---------------- photos: helpers and routes ----------------

describe("photo helpers", () => {
  it("knows a JPEG, reads data URLs, and keeps paths tame", () => {
    expect(isJpeg(JPEG)).toBe(true);
    expect(isJpeg(PNG)).toBe(false);
    expect(jpegFromDataUrl(`data:image/jpeg;base64,${JPEG_B64}`)).toEqual(JPEG);
    expect(jpegFromDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBeNull();
    expect(jpegFromDataUrl("javascript:alert(1)")).toBeNull();
    expect(photoPathFor("../../etc/passwd")).toBe("etcpasswd.jpg");
  });

  it("the phone can't set the photo path; only the server does", () => {
    expect(contactPatchFromBody({ selfiePath: "someone-else.jpg", name: "A" })).toEqual({ name: "A" });
  });
});

describe("photo and vCard routes", () => {
  let store: MemoryStore;
  let photos: MemoryPhotoStore;
  let cookie: string;

  beforeAll(() => {
    process.env.OWNER_PASSCODE = "correct-horse";
    process.env.SESSION_SECRET = "s".repeat(40);
  });
  afterAll(() => {
    delete process.env.OWNER_PASSCODE;
    delete process.env.SESSION_SECRET;
    _setStore(undefined);
    _setPhotoStore(undefined);
  });
  beforeEach(() => {
    store = new MemoryStore();
    photos = new MemoryPhotoStore();
    _setStore(store);
    _setPhotoStore(photos);
    cookie = `wwt_owner=${makeOwnerToken()}`;
  });

  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const put = (id: string, body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = { cookie }) =>
    new Request(`http://localhost/api/contacts/${id}/photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg", ...headers }, body });

  it("saves the full-size photo, hands back a URL, and removes it with the contact", async () => {
    const { PUT, GET } = await import("@/app/api/contacts/[id]/photo/route");
    const { DELETE } = await import("@/app/api/contacts/[id]/route");
    const c = await store.createContact({ name: "Marcus Lee", selfieThumb: `data:image/jpeg;base64,${JPEG_B64}` });

    expect((await PUT(put(c.id, JPEG, {}), ctx(c.id))).status).toBe(401);
    expect((await PUT(put(c.id, PNG), ctx(c.id))).status).toBe(415);
    expect((await PUT(put("nope", JPEG), ctx("nope"))).status).toBe(404);

    const ok = await PUT(put(c.id, JPEG), ctx(c.id));
    expect(ok.status).toBe(200);
    expect((await store.getContact(c.id))?.selfiePath).toBe(`${c.id}.jpg`);

    const got = await GET(new Request(`http://localhost/api/contacts/${c.id}/photo`, { headers: { cookie } }), ctx(c.id));
    expect(got.status).toBe(200);
    expect((await got.json()).url).toBe(`data:image/jpeg;base64,${JPEG_B64}`);
    const anon = await GET(new Request(`http://localhost/api/contacts/${c.id}/photo`), ctx(c.id));
    expect(anon.status).toBe(401);

    const del = await DELETE(new Request(`http://localhost/api/contacts/${c.id}`, { method: "DELETE", headers: { cookie } }), ctx(c.id));
    expect(del.status).toBe(200);
    expect(await photos.get(`${c.id}.jpg`)).toBeNull();
  });

  it("an older contact with only a thumbnail answers 404, so the viewer keeps the thumbnail", async () => {
    const { GET } = await import("@/app/api/contacts/[id]/photo/route");
    const c = await store.createContact({ name: "Old", selfieThumb: `data:image/jpeg;base64,${JPEG_B64}` });
    const res = await GET(new Request(`http://localhost/api/contacts/${c.id}/photo`, { headers: { cookie } }), ctx(c.id));
    expect(res.status).toBe(404);
  });

  it("refuses a photo over the size limit", async () => {
    const { PUT } = await import("@/app/api/contacts/[id]/photo/route");
    const c = await store.createContact({ name: "Big" });
    const big = new Uint8Array(3_100_000);
    big.set(JPEG.slice(0, 3));
    expect((await PUT(put(c.id, big), ctx(c.id))).status).toBe(413);
  });

  it("serves a vCard with the full photo, or the thumbnail for older contacts, to the owner only", async () => {
    const { GET } = await import("@/app/api/contacts/[id]/vcard/route");
    const thumbB64 = Buffer.from(new Uint8Array([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9])).toString("base64");
    const c = await store.createContact({ name: "Marcus Lee", company: "Northline", email: "m@example.com", selfieThumb: `data:image/jpeg;base64,${thumbB64}` });
    const get = (h: Record<string, string> = { cookie }) => GET(new Request(`http://localhost/api/contacts/${c.id}/vcard`, { headers: h }), ctx(c.id));

    expect((await get({})).status).toBe(401);
    let res = await get();
    expect(res.headers.get("content-type")).toContain("text/vcard");
    expect(res.headers.get("content-disposition")).toContain('filename="Marcus Lee.vcf"');
    let text = await res.text();
    expect(text).toContain("FN:Marcus Lee");
    expect(text).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${thumbB64}`);

    await photos.put(c.id, JPEG);
    await store.updateContact(c.id, { selfiePath: photoPathFor(c.id) });
    res = await get();
    text = await res.text();
    expect(text).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${JPEG_B64}`);
  });
});
