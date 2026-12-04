import { Button, Container, Heading, Text } from "@medusajs/ui";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";

/**
 * Operator access notice on Settings -> Users.
 *
 * This list is where an admin naturally goes to add someone, but it only manages console logins.
 * Reaching the console also needs a row in the operator directory, membership of the Cloudflare
 * Access group, and TOTP enrolment — none of which this page creates. Inviting here alone produces a
 * login that the gate refuses with "not on the ops staff list", which reads like a bug.
 *
 * The notice states that plainly and puts the real door one click away.
 */
export const config = defineWidgetConfig({
  zone: "users.list.before",
});

const OpsAccessNotice = () => {
  return (
    <Container className="p-4">
      <Heading level="h2">Operator access</Heading>
      <Text size="small" className="text-ui-fg-subtle">
        Who can reach this console is managed in the staff directory. Inviting there adds the person
        to Cloudflare Access, creates their account and emails the setup link. Inviting from this
        page creates a login with no operator access.
      </Text>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="small"
          onClick={() => {
            window.location.href = "/ops/staff";
          }}
        >
          Open staff directory
        </Button>
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            window.location.href = "/ops/invite";
          }}
        >
          Set my own password
        </Button>
      </div>
    </Container>
  );
};

export default OpsAccessNotice;
