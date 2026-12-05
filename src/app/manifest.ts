import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Who Was That?",
    short_name: "Who Was That",
    description: "Talk for 15 seconds. They get the follow-up before you say goodbye.",
    start_url: "/",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#f26b4f",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
