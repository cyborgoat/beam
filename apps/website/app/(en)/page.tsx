import { Home, metadataFor } from "@/components/home";

export const metadata = metadataFor("en");

export default function Page() {
  return <Home locale="en" />;
}
