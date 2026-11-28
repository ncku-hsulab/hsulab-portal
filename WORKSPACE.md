# HsuLab workspace

Two independent repositories share a parent directory:

| Directory  | Repository                  | Responsibility                                                              |
| ---------- | --------------------------- | --------------------------------------------------------------------------- |
| `website/` | `ncku-hsulab/hsulab-web`    | Public website, content, members and bookings                               |
| `portal/`  | `ncku-hsulab/hsulab-portal` | Accounts, SSO, application directory, mailbox and infrastructure management |

Keep the repository and domain spelling `portal`. Each repository owns its dependencies, database, migrations, CI and releases. The workspace directory is not a third Git repository.

## Documentation

- [Local development](docs/LOCAL-DEVELOPMENT.md): installation, services, URLs and shutdown.
- [CI/CD](docs/CI-CD.md): cached builds, release commands and deployment gates.
- [Production deployment](DEPLOYMENT.md): OAuth, mail and operational configuration.
- [Kubernetes infrastructure](deploy/k8s/README.md): topology, persistence, backups and recovery.
- [Mailbox](MAILBOX-PLAN.md): message flow, permissions and retention.
- [TODO](TODO.md): remaining implementation and acceptance work.
- Product scope: [Portal requirements](REQUIREMENTS.md), [website requirements](../website/REQUIREMENTS.md).
- Development conventions: [shared rules](devtools/AGENTS.shared.md), [coding style](devtools/CODING_STYLE.md), [UI conventions](devtools/UI_STACK.md).

Links are relative to this file's canonical location in `portal/`.

## Repository boundaries

Portal owns identities, verified addresses, sessions and role grants. Website owns member profiles, publications, content and appointments. Website links a member to a verified OIDC `(issuer, subject)`; matching email addresses do not establish ownership. Portal administrator privileges do not implicitly grant website administrator privileges.

Public website reads do not depend on a live Portal response. Protected operations must validate their application role, member binding and session freshness. API boundaries and generated contracts keep the repositories independent.

## Shared development tools

`portal/devtools/` is the versioned source for shared development rules, GSAP skills, skill locks and project MCP configuration. Workspace and repository discovery paths use relative symbolic links to that source. Do not maintain separate copies.

Clone both repositories into sibling `website/` and `portal/` directories to use the shared tools. Website builds remain independent of these development-only links. Client authorizations and provider credentials are not shared through Git.

Portal pins Bun 1.4.4 and Node.js 24.20.0 in `mise.toml` (Bun 1.4.4 fixes CVE-2026-111497; the website repository pins its own Bun version). Bun manages dependencies. Website production SSR runs on Bun; Portal identity services run on Node.js.
