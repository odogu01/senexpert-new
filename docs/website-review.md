# Website review

## Corrected

- Public contact submissions now persist in the administrator Contact Messages inbox.
- Calendar meetings persist and attendees are retained. Month navigation handles short months.
- Report actions download workbooks or open the relevant report page.
- Dashboard hook order is stable across roles and overview access has a role-appropriate fallback.
- Inventory search and quick actions navigate to working destinations.
- Dashboard tool status totals count units consistently.
- Mobile sidebar breakpoint matches the dashboard shell.
- Settings now links to working profile and notification pages.
- Placeholder footer links were removed.

## Configuration and follow-up

- Supply approved privacy policy, terms and social profile URLs before adding those footer links.
- Contact submissions are stored in MongoDB and appear in Contact Messages. No email is sent for contact submissions.
- Calendar meetings and contact messages use new collections created on first insert.
- The settings page previously displayed controls without persistence. Company timezone remains configured through the deployment environment.
- Existing annual inventory migration remains pending. Follow the rollout instructions in annual-inventory.md.
- Authenticated browser flows and actual SMTP delivery require a configured deployment and representative accounts for end-to-end verification.
