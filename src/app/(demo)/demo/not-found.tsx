import { FeedbackContent } from "@/components/feedback/feedback-screen";
import { ButtonLink } from "@/components/ui/button";
export default function Page() { return <FeedbackContent code="404" title="Demo page not found" description="Return to the public demo to continue exploring." actions={<ButtonLink href="/demo/dashboard">Demo dashboard</ButtonLink>} />; }
