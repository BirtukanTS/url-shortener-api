import { pool } from '../db';

/**
 * Promote an existing user to admin:  npm run make-admin -- someone@example.com
 * Done from the command line (not through the API) so nobody can make themselves admin.
 */
async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: npm run make-admin -- <email>');
    process.exitCode = 1;
    return;
  }

  const result = await pool.query("UPDATE users SET role = 'admin' WHERE lower(email) = $1", [email]);
  console.log(result.rowCount ? `${email} is now an admin.` : `No user found with email ${email}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
