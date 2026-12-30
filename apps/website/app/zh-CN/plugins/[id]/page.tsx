import { PluginDetailPage, detailMetadata } from "@/components/plugin-detail-page";
import { renamedPlugin, sitePluginParams } from "@/lib/plugins";

type Props = { params: Promise<{ id: string }> };

export function generateStaticParams() {
  return sitePluginParams();
}

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  return detailMetadata(renamedPlugin(id)?.id ?? id, "zh-CN");
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const next = renamedPlugin(id);
  if (next) {
    const destination = "/zh-CN" + next.detailPath;
    return <><meta httpEquiv="refresh" content={"0; url=" + destination} /><a href={destination}>{next.name}</a></>;
  }
  return <PluginDetailPage id={id} locale="zh-CN" />;
}
