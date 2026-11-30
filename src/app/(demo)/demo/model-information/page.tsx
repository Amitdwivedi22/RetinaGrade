import type { Metadata } from "next";
import { ModelInformationContent } from "@/components/model-information-content";
export const metadata: Metadata = { title: "Demo Model Information" };
export default function Page() { return <ModelInformationContent demo />; }
