import { Suspense } from "react";
import PersonView from "@/components/PersonView";

async function Person({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PersonView id={decodeURIComponent(id)} />;
}

export default function PersonPage({ params }: PageProps<"/people/[id]">) {
  return (
    <Suspense fallback={null}>
      <Person params={params} />
    </Suspense>
  );
}
