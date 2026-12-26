import { PluginDetailPage, detailMetadata } from "@/components/plugin-detail-page";
import { listSitePlugins } from "@/lib/plugins";

type Props = { params: Promise<{ id: string }> };

export function generateStaticParams() {
  return listSitePlugins().map(({ id }) => ({ id }));
}

export async function generateMetadata({ params }: Props) {
  return detailMetadata((await params).id, "en");
}

export default async function Page({ params }: Props) {
  return <PluginDetailPage id={(await params).id} locale="en" />;
}
