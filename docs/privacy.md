# Privacy and data handling

What the job platform stores about its users, where it goes and how it is deleted (#26).
It describes the code as it is; update it together with the code.

## What we store

| Data | Where | Why | How long |
|---|---|---|---|
| Nickname, email | `users` | Account and login | Until the account is deleted |
| Password | `users.password_hash`, scrypt with a random salt | Login. The password itself is never stored or logged | Until the account is deleted |
| Login session | `sessions`: SHA-256 of the token, expiry | Stay logged in. The token itself is only on the user's device | 30 days, or until logout |
| CV text | `cvs.text`: text extracted from the uploaded PDF | Build the skills profile | Until the CV or the account is deleted |
| Skills profile | `cvs.profile`: skills, experience titles and years, education, languages | Show the profile and compute matches | Same as the CV |
| Match results | `cv_job_matches`: score and skill-by-skill result per job | Show how a CV fits jobs | Same as the CV |
| Saved jobs and applications | `applications`: job, status, optional note | Track applications | Until removed by the user or the account is deleted |

Not stored: the PDF file and its file name (the PDF is only held in memory while the text is
extracted), the plain password, the plain session token.

Job postings (`jobs`, `job_requirements`) and the skill embedding cache (`skill_embeddings`)
come from public job ads and a skills list; they contain no user data.

## Who else receives data

- **Google Gemini API.** To build the skills profile, the matching worker sends the CV text to
  the Gemini API. Before that, email addresses and phone numbers are replaced with `[email]` and
  `[phone]` (`matching/privacy.py`). **Names and the rest of the text are sent.** What Google
  keeps depends on the API terms of the key in use; we do not promise more than that.
- **Nothing else.** Skill normalisation and matching run on our own servers with a local model
  (sentence-transformers); they send nothing out.
- **Hosting.** In the cloud deployment (#8) the database and the API run on AWS.

## Logs and error messages

- The API never writes CV text, passwords or session tokens to logs or to error responses.
  For database errors only the error code, constraint and message are logged, not the row
  (`error_for_log` in `backend/src/errors.ts`).
- The worker logs only CV ids, attempt numbers and error types. `cvs.profile_error` holds a
  short technical reason, never CV text, and is not shown to users.

## Deleting data

| What | How | What is removed |
|---|---|---|
| One CV | `DELETE /cvs/:id` | The CV text, its profile and its matches. If the worker is processing it at that moment, its result is dropped |
| A saved job / application | `DELETE /applications/:job_id` | That application and its note |
| Log out | `POST /auth/logout` | That session |
| The whole account | `DELETE /auth/me` with the password | The user, all sessions, all CVs with profiles and matches, all applications (database `ON DELETE CASCADE`) |

Deletion is immediate and final; there is no soft delete and no backup of single users.
CV text that was already sent to the Gemini API cannot be recalled from our side.

## For developers

- New tables with user data must reference `users` (directly or through `cvs`) with
  `ON DELETE CASCADE`, and be added to this document.
- Tests use made-up people only (`backend/test/helpers/pdf.ts`, `matching/test_cvs/`).
