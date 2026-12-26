import { PluginsPage, metadataFor } from "@/components/plugins-page";

export const metadata = metadataFor("zh-CN");

export default function Page() {
  return <PluginsPage locale="zh-CN" />;
}
