import { Users } from "@medusajs/icons";
import { Button, Container, Heading, Text } from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";

/**
 * Door from the console into the operator directory.
 *
 * Staff, roles and access removal are served by the Experience API at /ops/staff, not by this
 * console, so the directory cannot be a normal in-app route. A nav entry that opens it in place is
 * still worth having: without it the page is only reachable by typing a URL, which is how an
 * invitation step gets forgotten.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Staff & access",
  icon: Users,
  rank: 95,
};

export default function OpsStaffEntry() {
  return (
    <SingleColumnPage>
      <Container className="p-6">
        <Heading level="h1">Staff &amp; access</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          Adding people, changing roles and removing access happen in the operator directory. It is
          served outside this console, so it opens in the same tab and comes back here when you are
          done.
        </Text>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => { window.location.href = "/ops/staff"; }}>
            Open staff directory
          </Button>
          <Button variant="secondary" onClick={() => { window.location.href = "/dashboard/"; }}>
            Back to console
          </Button>
        </div>
      </Container>
    </SingleColumnPage>
  );
}
