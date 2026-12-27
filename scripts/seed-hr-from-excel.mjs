import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/index.js";

function loadEnvDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) throw new Error(".env file not found");
  const line = fs
    .readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL not found in .env");
  return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
}

function excelSerialToUtcDate(serial) {
  if (typeof serial !== "number" || !Number.isFinite(serial) || serial < 20000) return null;
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  return isNaN(d.getTime()) ? null : d;
}

function inferCategory(dept, desig) {
  const d = (dept || "").toLowerCase();
  const g = (desig || "").toLowerCase();
  if (g.includes("trainee") && (g.includes("winder") || d.includes("w/m"))) return "TRAINEE_WINDER_MAN";
  if (g.includes("winder") || d.includes("w/m")) return "WINDER_MAN";
  if ((g.includes("trainee") || d.includes("/tr/")) && (g.includes("loom") || d.includes("loom"))) {
    return "TRAINEE_LOOM_OPERATOR";
  }
  if (g.includes("loom") && !g.includes("supervisor") && !g.includes("fitter")) return "LOOM_OPERATOR";
  if (d.includes("female") && d.includes("helper")) return "FEMALE_HELPER";
  if (g === "helper f") return "FEMALE_HELPER";
  if (d.includes("helper") || (g.includes("helper") && !g.includes("store"))) return "MALE_HELPER";
  if (
    d.includes("electrical") ||
    d.includes("store") ||
    d.includes("fabricator") ||
    d.includes("security") ||
    d.includes("driver") ||
    d.includes("office")
  ) {
    return "OTHER";
  }
  return "FLOOR_STAFF";
}

function normalizeStatus(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "LEFT") return "LEFT";
  if (s === "LEAVE") return "ON_LEAVE";
  return "ACTIVE";
}

function cleanStr(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s || s === "0" || s.toLowerCase() === "not applicable" || s === "—") return null;
  return s;
}

async function main() {
  const excelPath = path.resolve(
    process.cwd(),
    "../HR Module Materials/01_Combined Sheet DEC 2026 (1).xlsx"
  );
  if (!fs.existsSync(excelPath)) {
    throw new Error(`Workbook not found at ${excelPath}`);
  }

  const wb = XLSX.readFile(excelPath);
  const cs = wb.Sheets["Combined Sheet"];
  if (!cs) throw new Error("Combined Sheet missing");

  const pool = new Pool({ connectionString: loadEnvDatabaseUrl() });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  let upserted = 0;
  for (let r = 5; r <= 230; r++) {
    const code = cleanStr(cs[`B${r + 1}`]?.v);
    const name = cleanStr(cs[`C${r + 1}`]?.v);
    if (!code || !name) continue;

    const designation = cleanStr(cs[`D${r + 1}`]?.v) || "Staff";
    const doj = excelSerialToUtcDate(cs[`E${r + 1}`]?.v);
    const status = normalizeStatus(cs[`F${r + 1}`]?.v);
    const rejoiningDate = excelSerialToUtcDate(cs[`G${r + 1}`]?.v);
    const rawEpf = cs[`H${r + 1}`]?.v;
    const epfNumber = cleanStr(rawEpf);
    const epfApplicable = Boolean(epfNumber);
    const rawEsi = cs[`K${r + 1}`]?.v;
    const esiNumber = cleanStr(rawEsi);
    const esiApplicable = Boolean(esiNumber);
    const department = cleanStr(cs[`N${r + 1}`]?.v) || "Floor Staff";
    const companyOrContractor = cleanStr(cs[`O${r + 1}`]?.v) || "Flexicom";
    const category = inferCategory(department, designation);

    const fpVal = cs[`FP${r + 1}`]?.v;
    const fuVal = cs[`FU${r + 1}`]?.v;
    let payType = "MONTHLY";
    let baseSalary = 0;
    if (typeof fpVal === "string" && fpVal.toUpperCase().includes("/DAY")) {
      payType = "DAILY";
      baseSalary = parseFloat(fpVal.replace(/[^0-9.]/g, "")) || Number(fuVal) || 0;
    } else if (typeof fpVal === "number" && Number.isFinite(fpVal)) {
      payType = "MONTHLY";
      baseSalary = fpVal;
    } else if (typeof fuVal === "number" && Number.isFinite(fuVal)) {
      payType = "DAILY";
      baseSalary = fuVal;
    }

    const shiftHours = category === "FEMALE_HELPER" ? 10.0 : 12.0;
    const bankName = cleanStr(cs[`HA${r + 1}`]?.v);
    const bankBranch = cleanStr(cs[`HB${r + 1}`]?.v);
    const ifscCode = cleanStr(cs[`HC${r + 1}`]?.v);
    const bankAccountNo = cleanStr(cs[`HD${r + 1}`]?.v) || cleanStr(cs[`HE${r + 1}`]?.v);
    const rawMode = String(cs[`GZ${r + 1}`]?.v || "").toUpperCase();
    const defaultPaymentMode =
      rawMode.includes("CASH") ? "CASH" : rawMode.includes("CHEQUE") ? "CHEQUE" : bankAccountNo ? "BANK" : "CASH";

    await prisma.hrEmployee.upsert({
      where: { employeeCode: code },
      update: {
        name,
        designation,
        category,
        department,
        companyOrContractor,
        doj,
        rejoiningDate,
        status,
        payType,
        baseSalary,
        shiftHours,
        epfNumber,
        epfApplicable,
        esiNumber,
        esiApplicable,
        defaultPaymentMode,
        bankName,
        bankBranch,
        ifscCode,
        bankAccountNo,
        isActive: status !== "LEFT",
      },
      create: {
        employeeCode: code,
        name,
        designation,
        category,
        department,
        companyOrContractor,
        doj,
        rejoiningDate,
        status,
        payType,
        baseSalary,
        shiftHours,
        epfNumber,
        epfApplicable,
        esiNumber,
        esiApplicable,
        defaultPaymentMode,
        bankName,
        bankBranch,
        ifscCode,
        bankAccountNo,
        isActive: status !== "LEFT",
      },
    });
    upserted++;
  }

  console.log(`Seeded ${upserted} HR employees from Combined Sheet.`);
  await prisma.$disconnect();
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
