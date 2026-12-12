import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Awesome Fretboard | See what you play",
  description: "A local-first guitar practice space. Import a score and follow it on an interactive fretboard.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="m-0 bg-background font-sans text-sm text-text antialiased">{children}</body>
    </html>
  );
}
