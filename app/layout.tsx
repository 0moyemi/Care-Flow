import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CareFlow — Find Wasted Hospital Beds & Medicines",
  description:
    "Find wasted hospital beds and medicines, test simple fixes, and see the payoff in extra patients, money, and carbon saved.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
