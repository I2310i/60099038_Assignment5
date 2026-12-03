# GitHub steps to complete yourself

No GitHub connection, push, release, or repository change was performed for this revision.

1. Keep a copy of your existing Assignment 4 source and its required tag. Preserve existing releases.
2. Review evidence/Disclouser.pdf with the submission documents.
3. Upload the Assignment 5 source files, including evidence and photos, to your repository. Do not upload node_modules, .env, or generated private invoices.
4. Commit the actual work you perform. The brief asks for commits at major feature milestones. A final ZIP cannot create a historical development sequence, so do not claim that sequence if it was not recorded.
5. Create the required Assignment 5 release or tag on the final source. Confirm that the instructor can open the repository.
6. Put the actual repository URL in the D2L submission comments and submit the ZIP.

Run locally before upload:

```sh
npm ci
cp .env.example .env
npm run seed
npm run setup:ethereal
npm start
```

Set your MongoDB configuration in .env before seeding. Skip seed when using an already populated, converted Assignment 4 database.
