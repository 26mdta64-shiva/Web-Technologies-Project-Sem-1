# Student Record Management — Project Progress Through Phase 4

## Overview

This project is a browser-based student assessment and academic follow-up application. Faculty administrators can sign in, add and review student assessment records, view performance summaries, and track support interventions.

This document describes what is present in the project now, based on its source files and Phase 4 tests. The repository does not include a formal phase-by-phase assignment specification or history, so the phase groupings below are a practical summary of the implemented functionality—not a claim that they match an external rubric exactly.

## Implementation by stage

### Foundation: application pages and navigation

- Built the application as a set of HTML pages styled with a shared CSS file.
- Added a sign-in page and a consistent faculty workspace layout with sidebar navigation.
- Added the main application pages:
  - `index.html` — login
  - `add-record.html` — assessment entry
  - `view-records.html` — searchable assessment list
  - `dashboard.html` — academic summary
  - `reports.html` — department summaries and intervention follow-up
  - `academic-insight.html` — academic review alerts
- Connected the pages to shared browser-side behavior in `validate.js`.

### Records and curriculum

- Added a curriculum catalog in `curriculum.json`, organized by department, semester, and subject.
- Implemented record entry for student identity, department, semester, subject, marks, assessment type, and assessment date.
- The department, semester, and subject choices are linked so users select subjects available for the chosen curriculum.
- Added client-side form feedback and server-side validation. The server checks required student and course fields, name and roll-number formats, curriculum membership, marks from 0 to 100, optional email format, and valid assessment dates.
- Prevented reuse of a roll number for a different student and rejected duplicate assessments for the same roll, course, assessment type, and date.
- Persisted records to `records.json`, and loaded them again when the server restarts.
- Added record search, combined department/semester/subject filters, and sorting by date, student, roll number, or marks. Filtering and sorting do not mutate the source list.

### Dashboard and reports

- Added authenticated API data for the dashboard and reports.
- Summarized unique students, assessment-record counts, subject averages, department totals, and intervention status.
- Added a dashboard view for subject-wise performance and intervention follow-up metrics.
- Added report tables and summary cards in the Reports & follow-up page.

### Phase 4: authentication, academic insight, and interventions

- Added administrator sign-in and sign-out, session cookies, session expiration, and a session-status endpoint.
- Protected application pages and student-data APIs so unauthenticated requests are redirected or rejected.
- Required a CSRF token for data-changing requests.
- Added rule-based academic review alerts derived from saved assessment records:
  - A latest score below the configured threshold.
  - Repeated low scores.
  - A decline across recorded results.
- Presented these as faculty review prompts rather than automated conclusions.
- Added intervention follow-up records with a student roll number, intervention type, notes, status, and optional follow-up date.
- Supported creating interventions and changing their status, with validation for status values and dates.
- Persisted interventions in `interventions.json`; calculated open, completed, and overdue follow-up counts for summaries.

## Architecture and data flow

- **Frontend:** HTML, CSS, and browser JavaScript (`validate.js`).
- **Backend:** Node.js built-in HTTP server (`server.js`); no third-party runtime dependencies are required by the implementation.
- **Data storage:** Local JSON files (`records.json`, `interventions.json`) and a JSON curriculum catalog (`curriculum.json`). This is file-based storage, not a database.
- **Communication:** Browser pages call the server's JSON APIs. The server validates and persists changes and returns data used by the pages.

## Verification completed

The Phase 4 integration suite was run with:

```powershell
node --test phase4.test.js
```

Result: **8 tests passed, 0 failed.** The tests cover protected access, empty-data summaries, record validation and persistence, dashboard calculations, academic warning rules, intervention validation and updates, persistence after restart, and record filtering/search/sorting.

The application was also started with `node server.js`. The login page responded successfully at `http://127.0.0.1:3000/` (HTTP 200).

## Running the project

From the `Student-record-management` directory:

```powershell
node server.js
```

Then open `http://127.0.0.1:3000/` in a browser. To run the Phase 4 tests, open another terminal in the same directory and run:

```powershell
node --test phase4.test.js
```

The server reads `PORT`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD` environment variables. `server.js` currently supplies development fallback credentials when administrator variables are not set; configure credentials through the environment and replace development defaults before deployment.

## Scope notes and limitations

- The available tests give good evidence for the behaviors exercised in Phase 4, but they do not prove conformance to a separate phase rubric that is not present in the project.
- Records and interventions are stored in local JSON files. There is no database, multi-user persistence layer, or record edit/delete workflow evidenced by the current application.
- Sessions are held in server memory, so a server restart clears active sign-ins even though saved records and interventions remain on disk.
- `er-diagram-preview.md` currently contains a customer/order/conversation schema, which does not describe this student-record application and should not be treated as its current data model.
- The project data files contain sample-looking student entries. Avoid publishing those records or their contact details in documentation, screenshots, or source-control history.
