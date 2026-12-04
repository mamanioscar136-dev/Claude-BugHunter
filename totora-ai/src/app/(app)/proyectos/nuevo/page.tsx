import { NewProjectForm } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";

export const metadata = { title: "Crear proyecto" };

export default async function NewProjectPage() {
  await requireUser();
  return (
    <>
      <PageHeader title="Crear proyecto" subtitle="Describe en lenguaje natural lo que quieres construir" />
      <Card className="max-w-3xl">
        <NewProjectForm />
      </Card>
    </>
  );
}
