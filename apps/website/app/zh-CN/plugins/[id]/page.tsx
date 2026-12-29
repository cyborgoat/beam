import { PluginDetailPage, detailMetadata } from "@/components/plugin-detail-page";
import { listSitePlugins } from "@/lib/plugins";

type Props = { params: Promise<{ id: string }> };

export function generateStaticParams() {
  return listSitePlugins().flatMap(({ id, previousId }) => previousId ? [{ id }, { id: previousId }] : [{ id }]);
}

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  return detailMetadata(listSitePlugins().find(p => p.previousId === id)?.id ?? id, "zh-CN");
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const next = listSitePlugins().find(p => p.previousId === id);
  if (next) {
    const destination = "/zh-CN" + next.detailPath;
    return <><meta httpEquiv="refresh" content={"0; url=" + destination} /><a href={destination}>{next.name}</a></>;
  }
  return <PluginDetailPage id={id} locale="zh-CN" />;
}
