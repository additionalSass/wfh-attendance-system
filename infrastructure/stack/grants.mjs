// Pipe directly to the database operator's local socket. The SQL contains credentials.
import { readFileSync } from "node:fs";

const accounts = [
  ["attendance_runtime", "ATTENDANCE_RUNTIME_PASSWORD", "attendance_writer"],
  [
    "attendance_maintenance",
    "ATTENDANCE_MAINTENANCE_PASSWORD",
    "attendance_retention",
  ],
  ["workforce_runtime", "WORKFORCE_RUNTIME_PASSWORD"],
];
for (const [, name] of accounts) {
  if (!/^[0-9a-f]{48}$/u.test(process.env[name] ?? ""))
    throw new Error("Invalid " + name);
}
for (const file of ["attendance-writer.sql", "attendance-maintenance.sql"]) {
  process.stdout.write(
    readFileSync(new URL("../mysql/" + file, import.meta.url)),
  );
}
for (const [user, name, role] of accounts) {
  console.log(
    `CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${process.env[name]}' REQUIRE SSL;`,
  );
  if (role) {
    console.log(`GRANT '${role}' TO '${user}'@'%';
      SET DEFAULT ROLE '${role}' TO '${user}'@'%';`);
  } else {
    for (const table of ["employees", "sessions", "password_resets"]) {
      const rights =
        table === "password_resets"
          ? "SELECT, INSERT, UPDATE, DELETE"
          : "SELECT, INSERT, UPDATE";
      console.log(`GRANT ${rights} ON workforce_db.${table} TO '${user}'@'%';`);
    }
    console.log(`GRANT SELECT ON workforce_db.departments TO '${user}'@'%';`);
  }
}
