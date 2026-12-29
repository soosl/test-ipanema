import AdminPage from "./schedule";

export default async function Page({ searchParams }: { searchParams: Promise<{ login?: string }> }) {
  return <AdminPage login={(await searchParams).login === "1"} />;
}
