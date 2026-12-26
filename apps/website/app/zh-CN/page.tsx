import { Home, metadataFor } from "@/components/home";

export const metadata = metadataFor("zh-CN");

export default function Page() {
  return <Home locale="zh-CN" />;
}
