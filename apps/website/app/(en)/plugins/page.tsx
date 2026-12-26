import { PluginsPage, metadataFor } from "@/components/plugins-page";

export const metadata = metadataFor("en");

export default function Page() {
  return <PluginsPage locale="en" />;
}
