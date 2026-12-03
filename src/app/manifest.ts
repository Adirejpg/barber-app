import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "תורים למספרה",
    short_name: "תורים",
    start_url: "/admin",
    display: "standalone",
    dir: "rtl",
    lang: "he",
    background_color: "#f5f7f4",
    theme_color: "#14463c",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
