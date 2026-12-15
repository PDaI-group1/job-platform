# What happens to your data

[Backend guide](Common.md) · [CV processing](cv-processing.md) · [Account API](api.md#accounts)

When you upload a CV, SkillMarket reads the PDF in memory and keeps the extracted text. We discard the file and its name. **The text we keep can still contain personal details.**

## What goes to Gemini

To build your skills profile, our worker sends the extracted text to Google’s Gemini API. Before it sends the text, it replaces detected email addresses with `[email]` and phone numbers with `[phone]`. Your name, work history and other identifying details may still appear in the text. These replacements apply to the outgoing copy. The text stored in our database can still contain your contact details.

We also send public job descriptions to Gemini to extract job requirements. Skill normalization and comparisons between your profile and jobs run on our own infrastructure. The comparison itself doesn’t send your CV to Gemini again.

SkillMarket runs on AWS. Google’s handling of requests depends on the terms that apply to the Gemini API account in use. We can delete records from SkillMarket, but we can’t recall text already sent to Gemini.

## What we keep

| Data | Why we keep it | When it goes away |
| --- | --- | --- |
| Nickname, email and a salted password hash | To identify your account and check your password | When you delete the account |
| Session token hash and expiry | To keep you signed in across visits | Signing out ends the current session. A session expires after 30 days. Expired records may remain until cleanup. |
| Extracted CV text and processing details | To build the profile and retry interrupted work | When you delete the CV or account |
| Skills, experience, education and languages | To show your profile and compare it with jobs | When you delete the CV or account |
| Job scores and skill breakdowns | To explain how your CV fits each role | When you delete the CV or account |
| Saved jobs, application statuses and notes | To keep your own application history | When you remove the entry or delete the account |

## Deleting your data

Deleting a CV leaves your saved jobs in place. Removing a saved job also removes its note. Signing out leaves your account and other sessions in place.

| Action | API request | What the database removes |
| --- | --- | --- |
| Delete one CV | `DELETE /cvs/:id` | Text, profile, processing details and matches. The worker discards any late result. |
| Remove a saved job | `DELETE /applications/:job_id` | Your application record and note. The public listing remains. |
| Sign out | `POST /auth/logout` | The session for the token you sent. |
| Delete your account | `DELETE /auth/me` with your password | Your account, all sessions, CVs, profiles, matches and application records. |

Account deletion is currently available through the [API](api.md#delete-authme). These operations remove records from the application database immediately. The app has no undo option.

## For developers

- `users.password_hash` holds a salted scrypt hash. `sessions` stores a SHA-256 hash of the token. Keep raw passwords, session tokens and CV text out of logs and error responses.
- Use CV IDs, attempt numbers and error types to diagnose failures. Keep `cvs.profile_error` short and internal. See `backend/src/errors.ts` and `matching/privacy.py`.
- Link new user-owned data to `users` directly or through `cvs` with `ON DELETE CASCADE`. Update this page and test deletion. Use fictional CVs from `backend/test/helpers/pdf.ts` or `matching/test_cvs/`.
