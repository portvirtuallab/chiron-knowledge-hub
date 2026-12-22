# CHIRON Knowledge Hub

The Knowledge Hub of **CHIRON**, the network of educators teaching with Port Virtual Lab.
Run by Escola Europea – Intermodal Transport · part of [pvl.one](https://www.pvl.one) · live site: [chiron.escolaeuropea.eu](https://chiron.escolaeuropea.eu)

## Contents

```
hub/index.html        Knowledge Hub (single self-contained page, published at /hub/)
assets/               Images (logo, Lina, testimonials) – see assets/README.md
apps-script/          Google Apps Script bridge: page forms → Clientify
  Code.gs
  appsscript.json
```

The existing home page of chiron.escolaeuropea.eu is **not** touched. The Hub lives in `/hub/` so it can be reviewed before it is linked from the home.

## Editing content

Everything editable is in the `DATA` block at the top of the `<script>` in `hub/index.html`:

| Constant | What it holds |
|---|---|
| `EVENTS` | Sessions (CHIRON webinar plan). Past/upcoming is calculated from today's date. Put the YouTube link in `video` when a recording is published. |
| `RESOURCES` | Resource cards (case studies, templates, Try it tomorrow…). |
| `NEXT_EPISODES`, `POD_*` | PVL in Practice series. |
| `TEACHERS`, `THREADS`, `POTM`, `STORIES` | **Illustrative examples** for the pilot. Replace with real content. |
| `QUOTES` | Real testimonials from the PVL magazine. |
| `FORM_ENDPOINT` | URL of the Apps Script web app (see below). Empty = demo mode. |

## Clientify connection

The page never holds the Clientify API key. Forms post to a Google Apps Script web app, which holds the key and writes to Clientify:

- **Create your profile** → creates/updates the contact by email; tags `pvl-teacher`, `done-pvl-tot` when ticked, plus the access tags below; fields *Type of contact (new)*, *Center / University*, *CHIRON – Teaching areas*, *CHIRON – Show in directory*, *CHIRON – Topics of interest*; plus a note with the profile.
- **Ask the CHIRON team** → tag `chiron-request`, a note with the request and an email to the team. It does not give access.

### Next sessions and presentations

- **Next sessions** is read from the Google Sheet `Programme_CHIRON_2027` (folder "Programa Chiron"). Columns: Mes, Fecha prevista, Sesión, Objetivo docente, Estado, Enlace de registro. Changes show up within 10 minutes. A date fills the day box and adds the calendar button; `Confirmado` in Estado means it is final; `Cancelado` hides the session. The goal is translated to English automatically. For another sheet, set `PROGRAMME_ID` in Script properties.
- **Registration**: paste the Clientify form link in the column `Enlace de registro` (heading must start with "Enlace"). With a link the session shows **Register**; without it, **Coming soon**. The form opens in a window, only for signed-in members: the script never sends the link to anyone else. Links to share are `…/?session=<title>`; changing a session's title changes its link.
- **Presentations** are always offered as PDF. If a folder has the same presentation as PDF and PowerPoint, only the PDF is listed; if it only has the PowerPoint, Google converts it when someone opens it.

### Who can open the Members library

Access = the Clientify tag `chiron`. Teachers sign in with their email and a 6-digit code sent to it.

- **Centre codes (off)** → not used now: the form has no field for them and `CHIRON_PINS` is empty. If turned on, a teacher confirms the email with the 6-digit code → `chiron` + `open lab` are added automatically.
- **Registers** → `chiron-pending`; the team gets an email with a link to approve.
- **By hand** → add or remove `chiron` in Clientify. Removing it ends access within 10 minutes.

This protects the library list. The Drive files are shared "Anyone with the link", so a direct link to a file still opens it.

### Deploying the script (once)

1. script.google.com → New project → paste `apps-script/Code.gs`.
2. Project settings → **Script properties**:
   - `CLIENTIFY_TOKEN` = Clientify API key (required)
   - `NOTIFY_EMAIL` = who gets requests and approval emails (optional; default teachers@escolaeuropea.eu). `TEAM_CC` in the code gets a copy
   - `SHEET_ID` = Google Sheet for a backup copy (optional, not used yet)
   - `CHIRON_PINS` = centre codes, one per Open Lab centre, e.g. `GENOVA-7K4M2Q=Università di Genova; ECAT-9T3XWP=Institut eCAT`. Separate with `;`, `,` or new lines. At least 6 characters; shorter ones are ignored. Spaces, hyphens and capitals do not matter. Never write real codes in this repository.
   - `MEMBERS_FOLDER_ID` = Drive folder of the members library (optional; defaults to "CHIRON – Members library"). Each subfolder is a category, in the order of its number (00, 01…). Folders named OLDS or marked "(antiguo)" are not shown. Files must be shared "Anyone with the link" so members can open them.
   - `TOKEN_SECRET` is created automatically on the first sign-in. Do not share it.
3. Run `testConnection` and `testAccess`, then `testProfile` (creates a test contact: check it in Clientify, then delete it).
4. Deploy → New deployment → Web app · Execute as: Me · Who has access: Anyone.
5. Copy the `/exec` URL into `FORM_ENDPOINT` in `hub/index.html`.

After changing the script, use **Deploy → Manage deployments → Edit → New version** so the URL stays the same.

## Privacy

- Directory profiles never show email; introductions go through the CHIRON team.
- Every form requires accepting the [privacy policy](https://escolaeuropea.eu/privacy-policy/); newsletter and directory are separate, optional consents.
