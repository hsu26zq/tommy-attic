import type { Metadata } from "next";
import "@mantine/core/styles.css";
// Titles and headings: one formal serif for English, Chinese and Japanese, served from this site.
// Each font is cut into small pieces; a browser only downloads the pieces for characters on screen, then caches them.
import "@fontsource/noto-serif/400.css";
import "@fontsource/noto-serif/400-italic.css";
import "@fontsource/noto-serif/600.css";
import "@fontsource/noto-serif-tc/400.css";
import "@fontsource/noto-serif-jp/400.css";
import "@fontsource/noto-serif-tc/600.css";
import "@fontsource/noto-serif-jp/600.css";
// real bold weights, so bold Chinese / Japanese / English text clearly stands out
import "@fontsource/noto-serif/700.css";
import "@fontsource/noto-serif-tc/700.css";
import "@fontsource/noto-serif-jp/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Notes", template: "%s" },
  description: "Notes.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* pick light or dark before the page draws, so it never flashes */}
        <meta name="theme-color" content="#fdfcfa" />
        <script dangerouslySetInnerHTML={{ __html: `try{var d=localStorage.getItem("ta_theme")==="dark";document.documentElement.dataset.theme=d?"dark":"light";document.querySelector('meta[name="theme-color"]').setAttribute("content",d?"#000000":"#fdfcfa")}catch(e){}` }} />
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
