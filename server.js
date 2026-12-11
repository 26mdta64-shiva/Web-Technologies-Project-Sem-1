const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const querystring = require("node:querystring");
const { randomUUID, randomBytes } = require("node:crypto");

const APP_PORT = Number(process.env.PORT) || 3000;
const MAX_BODY_SIZE = 64 * 1024;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, "records.json");
const INTERVENTIONS_FILE = path.join(ROOT, "interventions.json");
const SESSION_TTL_MS = 30 * 60 * 1000;
const INSIGHT_CONFIG = {
  lowMarksThreshold: 50,
  declineThreshold: 10,
  consecutiveLowCount: 2
};
const ALLOWED_ASSESSMENT_TYPES = new Set([
  "Assessment",
  "Quiz",
  "Assignment",
  "Midterm Exam",
  "Final Exam",
  "Practical",
  "Lab Assessment",
  "Project",
  "Presentation",
  "Seminar",
  "Viva"
]);
const PUBLIC_FILES = new Set([
  "index.html",
  "add-record.html",
  "view-records.html",
  "dashboard.html",
  "reports.html",
  "academic-insight.html",
  "style.css",
  "validate.js",
  "curriculum.json"
]);
const PROTECTED_FILES = new Set([
  "add-record.html",
  "view-records.html",
  "dashboard.html",
  "reports.html",
  "academic-insight.html"
]);
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const appState = {
  curriculum: {},
  records: [],
  interventions: [],
  sessions: new Map(),
  insightConfig: { ...INSIGHT_CONFIG }
};

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}

function parseCookies(headerValue) {
  const cookies = {};
  if (!headerValue) {
    return cookies;
  }
  for (const part of headerValue.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const separatorIndex = trimmed.indexOf("=");
    const key = separatorIndex >= 0 ? trimmed.slice(0, separatorIndex) : trimmed;
    const value = separatorIndex >= 0 ? trimmed.slice(separatorIndex + 1) : "";
    cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function getSessionFromRequest(request) {
  const cookies = parseCookies(request.headers.cookie || "");
  const sessionId = cookies.sessionId;
  if (!sessionId) {
    return null;
  }
  const session = appState.sessions.get(sessionId);
  if (!session) {
    return null;
  }
  if (session.expiresAt <= Date.now()) {
    appState.sessions.delete(sessionId);
    return null;
  }
  return session;
}

function setSessionCookies(response, request, sessionObject) {
  const isSecure = request.socket.encrypted || (request.headers["x-forwarded-proto"] || "").startsWith("https");
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  const cookieParts = [
    `sessionId=${sessionObject.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isSecure ? "; Secure" : ""}`,
    `csrfToken=${sessionObject.csrfToken}; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${isSecure ? "; Secure" : ""}`
  ];
  response.setHeader("Set-Cookie", cookieParts);
}

function clearSessionCookies(response) {
  response.setHeader("Set-Cookie", [
    "sessionId=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
    "csrfToken=; Path=/; SameSite=Lax; Max-Age=0"
  ]);
}

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isValidDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getAssessmentDate(record) {
  const candidate = record.assessmentDate || record.createdAt || null;
  if (!candidate) {
    return null;
  }
  const date = new Date(candidate);
  return Number.isNaN(date.getTime()) ? null : date;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let data = "";
    let received = 0;
    let settled = false;

    request.on("data", (chunk) => {
      received += chunk.length;
      if (received > MAX_BODY_SIZE) {
        if (!settled) {
          settled = true;
          request.destroy();
          reject(Object.assign(new Error("Request body exceeds the supported size limit."), { statusCode: 413 }));
        }
        return;
      }
      data += chunk.toString("utf8");
    });

    request.on("end", () => {
      if (!settled) {
        resolve(data);
      }
    });

    request.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

async function parseBody(request) {
  const contentType = (request.headers["content-type"] || "").toLowerCase();
  const rawBody = await readRequestBody(request);
  if (!rawBody) {
    return {};
  }

  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(rawBody);
    } catch (error) {
      const wrapped = new Error("Malformed JSON body.");
      wrapped.statusCode = 400;
      throw wrapped;
    }
  }

  if (contentType.includes("application/x-www-form-urlencoded")) {
    return querystring.parse(rawBody);
  }

  if (contentType.includes("multipart/form-data")) {
    return querystring.parse(rawBody);
  }

  try {
    return JSON.parse(rawBody);
  } catch (error) {
    return querystring.parse(rawBody);
  }
}

function sortByDateAscending(records) {
  return [...records].sort((left, right) => {
    const leftDate = getAssessmentDate(left)?.getTime() ?? new Date(left.createdAt || 0).getTime();
    const rightDate = getAssessmentDate(right)?.getTime() ?? new Date(right.createdAt || 0).getTime();
    return leftDate - rightDate;
  });
}

function validateRecordInput(formData, existingRecords = appState.records) {
  const studentName = normalizeString(formData.studentName || formData["studentName"]);
  const rollNumber = normalizeString(formData.rollNumber || formData["rollNumber"]).toUpperCase();
  const department = normalizeString(formData.department || formData["department"]);
  const semester = normalizeString(formData.semester || formData["semester"]);
  const subjectName = normalizeString(formData.subjectName || formData["subjectName"]);
  const marksValue = normalizeString(formData.marks || formData["marks"]);
  const email = normalizeString(formData.email || formData["email"]);
  const assessmentTypeValue = normalizeString(formData.assessmentType || formData["assessmentType"]);
  const assessmentType = assessmentTypeValue && ALLOWED_ASSESSMENT_TYPES.has(assessmentTypeValue) ? assessmentTypeValue : "Assessment";
  let assessmentDate = normalizeString(formData.assessmentDate || formData["assessmentDate"]);

  if (!studentName || !/^[\p{L}][\p{L}\p{M}'’ .\-]*$/u.test(studentName) || studentName.length > 100) {
    return { error: "Student name must include letters, spaces, and common name characters such as apostrophes and hyphens." };
  }
  if (!rollNumber || !/^[A-Z0-9-]+$/i.test(rollNumber) || rollNumber.length < 3 || rollNumber.length > 30) {
    return { error: "Roll number must be 3-30 characters and may only contain letters, numbers, and hyphens." };
  }
  if (!hasOwn(appState.curriculum, department)) {
    return { error: "Select a valid department from the curriculum." };
  }
  if (!hasOwn(appState.curriculum[department], semester)) {
    return { error: "Select a valid semester for the chosen department." };
  }
  const validSubjects = appState.curriculum[department][semester] || [];
  if (!validSubjects.includes(subjectName)) {
    return { error: "Choose a subject that belongs to the selected department and semester." };
  }
  if (!/^\d+$/.test(marksValue) || !Number.isInteger(Number(marksValue)) || Number(marksValue) < 0 || Number(marksValue) > 100) {
    return { error: "Marks must be a whole number between 0 and 100." };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address or leave this field blank." };
  }
  if (assessmentDate) {
    if (!isValidDateOnly(assessmentDate)) {
      return { error: "Assessment date must be a valid date." };
    }
  }

  const marks = Number(marksValue);
  const conflictingRollNumber = existingRecords.some((record) => {
    const existingRollNumber = normalizeString(record.rollNumber || "").toUpperCase();
    const existingStudentName = normalizeString(record.studentName || "").toLocaleLowerCase();
    return existingRollNumber === rollNumber && existingStudentName !== studentName.toLocaleLowerCase();
  });

  if (conflictingRollNumber) {
    return { error: "This roll number is already assigned to a different student." };
  }

  const recordKey = [
    rollNumber,
    department,
    String(semester),
    subjectName,
    assessmentType,
    assessmentDate
  ].join("|");

  if (existingRecords.some((record) => {
    const candidateKey = [
      normalizeString(record.rollNumber || "").toUpperCase(),
      normalizeString(record.department || ""),
      String(record.semester || ""),
      normalizeString(record.subjectName || ""),
      normalizeString(record.assessmentType || "Assessment"),
      normalizeString(record.assessmentDate || "")
    ].join("|");
    return candidateKey === recordKey;
  })) {
    return { error: "This record already exists for the same student, subject, assessment type and date." };
  }

  return {
    record: {
      id: randomUUID(),
      studentName,
      rollNumber,
      department,
      semester: Number(semester),
      subjectName,
      marks,
      email,
      assessmentType,
      assessmentDate: assessmentDate || null,
      createdAt: new Date().toISOString()
    }
  };
}

async function persistRecords(recordsToWrite) {
  const nextContent = `${JSON.stringify(recordsToWrite, null, 2)}\n`;
  await fs.writeFile(DATA_FILE, nextContent, "utf8");
  appState.records = recordsToWrite;
}

function saveRecord(record) {
  return new Promise((resolve, reject) => {
    const operation = Promise.resolve().then(async () => {
      const nextRecords = [...appState.records, record];
      await persistRecords(nextRecords);
      return record;
    });

    operation.then(resolve).catch((error) => {
      console.error("Could not persist student record:", error);
      reject(Object.assign(new Error("Failed to save the student record."), { statusCode: 500 }));
    });
  });
}

function createSession(username) {
  const sessionId = randomBytes(32).toString("hex");
  const csrfToken = randomBytes(24).toString("hex");
  const session = { id: sessionId, username, csrfToken, createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL_MS };
  appState.sessions.set(sessionId, session);
  return session;
}

function requireSession(request, response) {
  const session = getSessionFromRequest(request);
  if (!session) {
    sendJson(response, 401, { error: "Authentication required." });
    return null;
  }
  return session;
}

function requireCsrf(request, response, session) {
  if (!session) {
    return false;
  }
  const providedToken = request.headers["x-csrf-token"] || request.headers["x-xsrf-token"];
  if (!providedToken || providedToken !== session.csrfToken) {
    sendJson(response, 403, { error: "Invalid CSRF token." });
    return false;
  }
  return true;
}

function computeAcademicWarnings(recordsList) {
  const groups = new Map();

  for (const record of recordsList) {
    if (!record || !record.rollNumber || !record.subjectName) {
      continue;
    }
    const key = `${normalizeString(record.rollNumber).toUpperCase()}::${normalizeString(record.department)}::${String(record.semester || "")}::${normalizeString(record.subjectName)}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(record);
  }

  const warnings = [];
  for (const entries of groups.values()) {
    const ordered = sortByDateAscending(entries);
    const trace = ordered.map((entry) => Number(entry.marks));
    const latest = trace[trace.length - 1];
    const latestRecord = ordered[ordered.length - 1];

    if (latest < appState.insightConfig.lowMarksThreshold) {
      warnings.push({
        rule: "lowLatestScore",
        studentName: latestRecord.studentName,
        rollNumber: latestRecord.rollNumber,
        subjectName: latestRecord.subjectName,
        department: latestRecord.department,
        reason: "The most recent assessment is below the configured academic review threshold.",
        scores: [{ score: latest, date: getAssessmentDate(latestRecord)?.toISOString() || latestRecord.createdAt || "Unspecified" }],
        assessmentDate: getAssessmentDate(latestRecord)?.toISOString() || latestRecord.createdAt || null,
        facultyReviewRequired: true
      });
    }

    if (ordered.length < 2) {
      continue;
    }

    let lowRunStart = null;
    let lowRunWarningTriggered = false;

    for (let index = 0; index < ordered.length; index += 1) {
      const currentMarks = Number(ordered[index].marks);
      if (currentMarks < appState.insightConfig.lowMarksThreshold) {
        if (lowRunStart === null) {
          lowRunStart = index;
        }

        const runLength = index - lowRunStart + 1;
        if (runLength >= appState.insightConfig.consecutiveLowCount && !lowRunWarningTriggered) {
          const relevant = ordered.slice(lowRunStart, index + 1);
          warnings.push({
            rule: "repeatedLowPerformance",
            studentName: ordered[0].studentName,
            rollNumber: ordered[0].rollNumber,
            subjectName: ordered[0].subjectName,
            department: ordered[0].department,
            reason: "Two consecutive recorded assessments fall below the configured low-performance threshold.",
            scores: relevant.map((item) => ({ score: Number(item.marks), date: getAssessmentDate(item)?.toISOString() || item.createdAt || "Unspecified" })),
            assessmentDate: getAssessmentDate(relevant[relevant.length - 1])?.toISOString() || relevant[relevant.length - 1].createdAt || null,
            facultyReviewRequired: true
          });
          lowRunWarningTriggered = true;
        }
      } else {
        lowRunStart = null;
        lowRunWarningTriggered = false;
      }
    }

    if (trace.length >= 3) {
      const latestThree = ordered.slice(-3).map((entry) => Number(entry.marks));
      const declineMagnitude = latestThree[0] - latestThree[2];
      if (latestThree[0] > latestThree[1] && latestThree[1] > latestThree[2] && declineMagnitude >= appState.insightConfig.declineThreshold) {
        warnings.push({
          rule: "decliningPerformance",
          studentName: ordered[0].studentName,
          rollNumber: ordered[0].rollNumber,
          subjectName: ordered[0].subjectName,
          department: ordered[0].department,
          reason: "The most recent three comparable assessments show a meaningful decline in performance.",
          scores: latestThree,
          assessmentDate: getAssessmentDate(ordered[ordered.length - 1])?.toISOString() || ordered[ordered.length - 1].createdAt || null,
          facultyReviewRequired: true
        });
      }
    }

  }

  return warnings;
}

function getInterventionStatus(intervention) {
  return ["Open", "In Progress", "Completed"].includes(intervention.status)
    ? intervention.status
    : "Open";
}

function buildDashboardSummary() {
  const totalStudents = new Set(appState.records
    .map((record) => normalizeString(record.rollNumber).toUpperCase())
    .filter(Boolean)).size;
  const totalAssessmentRecords = appState.records.length;
  const warnings = computeAcademicWarnings(appState.records);
  const reviewStudents = new Set(warnings.map((warning) => normalizeString(warning.rollNumber).toUpperCase())).size;

  const subjectMap = new Map();
  let marksTotal = 0;
  let marksCount = 0;
  for (const record of appState.records) {
    const key = `${normalizeString(record.department)}::${normalizeString(record.subjectName)}`;
    if (!subjectMap.has(key)) {
      subjectMap.set(key, { subjectName: record.subjectName, department: record.department, total: 0, marksTotal: 0, marksCount: 0 });
    }
    const summary = subjectMap.get(key);
    summary.total += 1;
    const marks = Number(record.marks);
    if (Number.isFinite(marks) && marks >= 0 && marks <= 100) {
      summary.marksTotal += marks;
      summary.marksCount += 1;
      marksTotal += marks;
      marksCount += 1;
    }
  }

  const subjectWisePerformance = [...subjectMap.values()].map((item) => ({
    department: item.department,
    subjectName: item.subjectName,
    count: item.total,
    averageMarks: item.marksCount ? (item.marksTotal / item.marksCount).toFixed(1) : "N/A"
  }));

  const decliningStudents = new Set(warnings
    .filter((warning) => warning.rule === "decliningPerformance")
    .map((warning) => normalizeString(warning.rollNumber).toUpperCase())).size;
  const openInterventions = appState.interventions.filter((intervention) =>
    getInterventionStatus(intervention) === "Open" || getInterventionStatus(intervention) === "In Progress").length;
  const completedInterventions = appState.interventions.filter((intervention) =>
    getInterventionStatus(intervention) === "Completed").length;
  const today = new Date().toISOString().slice(0, 10);
  const overdueFollowUps = appState.interventions.filter((intervention) => {
    return (getInterventionStatus(intervention) === "Open" || getInterventionStatus(intervention) === "In Progress") &&
      isValidDateOnly(intervention.followUpDate || "") &&
      intervention.followUpDate < today;
  }).length;

  return {
    totalStudents,
    totalAssessmentRecords,
    averageMarks: marksCount ? (marksTotal / marksCount).toFixed(1) : "N/A",
    studentsRequiringAcademicReview: reviewStudents,
    subjectWisePerformance,
    studentsWithDecliningRecordedResults: decliningStudents,
    totalInterventions: appState.interventions.length,
    openInterventions,
    completedInterventions,
    overdueFollowUps,
    warnings,
    insightConfig: appState.insightConfig
  };
}

function buildReportData() {
  const dashboard = buildDashboardSummary();
  const today = new Date().toISOString().slice(0, 10);
  const departmentByStudent = new Map();
  for (const record of appState.records) {
    const rollNumber = normalizeString(record.rollNumber).toUpperCase();
    const department = normalizeString(record.department);
    if (rollNumber && department) {
      departmentByStudent.set(rollNumber, department);
    }
  }

  const departmentNames = new Set(Object.keys(appState.curriculum));
  const recordsByDepartment = new Map();
  for (const record of appState.records) {
    const department = normalizeString(record.department) || "Unassigned";
    departmentNames.add(department);
    if (!recordsByDepartment.has(department)) {
      recordsByDepartment.set(department, { assessmentRecords: 0, students: new Set(), marksTotal: 0, marksCount: 0 });
    }
    const summary = recordsByDepartment.get(department);
    summary.assessmentRecords += 1;
    const rollNumber = normalizeString(record.rollNumber).toUpperCase();
    if (rollNumber) {
      summary.students.add(rollNumber);
    }
    const marks = Number(record.marks);
    if (Number.isFinite(marks) && marks >= 0 && marks <= 100) {
      summary.marksTotal += marks;
      summary.marksCount += 1;
    }
  }

  const interventionSummary = {
    total: appState.interventions.length,
    byStatus: { Open: 0, "In Progress": 0, Completed: 0 },
    byType: []
  };
  const interventionsByType = new Map();
  const interventionsByDepartment = new Map();
  for (const intervention of appState.interventions) {
    const status = getInterventionStatus(intervention);
    const type = normalizeString(intervention.interventionType) || "Unspecified";
    const department = normalizeString(intervention.department) ||
      departmentByStudent.get(normalizeString(intervention.rollNumber).toUpperCase()) ||
      "Unassigned";
    departmentNames.add(department);
    interventionSummary.byStatus[status] += 1;

    if (!interventionsByType.has(type)) {
      interventionsByType.set(type, { interventionType: type, total: 0, byStatus: { Open: 0, "In Progress": 0, Completed: 0 } });
    }
    const typeSummary = interventionsByType.get(type);
    typeSummary.total += 1;
    typeSummary.byStatus[status] += 1;

    if (!interventionsByDepartment.has(department)) {
      interventionsByDepartment.set(department, { total: 0, open: 0, completed: 0, overdue: 0 });
    }
    const departmentSummary = interventionsByDepartment.get(department);
    departmentSummary.total += 1;
    if (status === "Open" || status === "In Progress") {
      departmentSummary.open += 1;
      if (isValidDateOnly(intervention.followUpDate || "") && intervention.followUpDate < today) {
        departmentSummary.overdue += 1;
      }
    } else if (status === "Completed") {
      departmentSummary.completed += 1;
    }
  }
  interventionSummary.byType = [...interventionsByType.values()];

  const departmentReports = [...departmentNames].sort((left, right) => left.localeCompare(right)).map((department) => {
    const assessmentSummary = recordsByDepartment.get(department);
    const interventionData = interventionsByDepartment.get(department) || { total: 0, open: 0, completed: 0, overdue: 0 };
    return {
      department,
      assessmentRecords: assessmentSummary?.assessmentRecords || 0,
      uniqueStudents: assessmentSummary?.students.size || 0,
      averageMarks: assessmentSummary?.marksCount
        ? (assessmentSummary.marksTotal / assessmentSummary.marksCount).toFixed(1)
        : "N/A",
      totalInterventions: interventionData.total,
      openInterventions: interventionData.open,
      completedInterventions: interventionData.completed,
      overdueFollowUps: interventionData.overdue
    };
  });

  return {
    ...dashboard,
    recordedStudents: dashboard.totalAssessmentRecords,
    recordsByDepartment: Object.fromEntries(Object.keys(appState.curriculum).map((department) => {
      const total = appState.records.filter((record) => record.department === department).length;
      return [department, total];
    })),
    departmentReports,
    interventionSummary
  };
}

async function readJsonArrayFromDisk(filePath, label) {
  try {
    const text = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      throw new Error(`${label} must contain a JSON array.`);
    }
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") {
      await fs.writeFile(filePath, "[]\n", "utf8");
      return [];
    }
    throw error;
  }
}

async function loadInitialData() {
  const curriculumText = await fs.readFile(path.join(ROOT, "curriculum.json"), "utf8");
  appState.curriculum = JSON.parse(curriculumText);
  appState.records = await readJsonArrayFromDisk(DATA_FILE, "records.json");
  appState.interventions = await readJsonArrayFromDisk(INTERVENTIONS_FILE, "interventions.json");
}

async function saveIntervention(intervention) {
  const next = [...appState.interventions, intervention];
  await fs.writeFile(INTERVENTIONS_FILE, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  appState.interventions = next;
  return intervention;
}

async function updateIntervention(interventionId, updatePayload) {
  const existingIntervention = appState.interventions.find((intervention) => intervention.id === interventionId);
  if (!existingIntervention) {
    return null;
  }
  const next = appState.interventions.map((intervention) => {
    if (intervention.id !== interventionId) {
      return intervention;
    }
    return {
      ...intervention,
      ...updatePayload,
      updatedAt: new Date().toISOString()
    };
  });
  await fs.writeFile(INTERVENTIONS_FILE, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  appState.interventions = next;
  return next.find((item) => item.id === interventionId) || null;
}

async function serveStaticFile(request, response, requestPath) {
  const url = new URL(requestPath, "http://localhost");
  const relativePath = url.pathname.replace(/^\/+/, "");
  if (!relativePath || relativePath.includes("..")) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  const fileName = relativePath === "" ? "index.html" : relativePath.split("/").pop();
  if (!PUBLIC_FILES.has(fileName)) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  const resolvedPath = path.resolve(ROOT, fileName);
  if (!resolvedPath.startsWith(ROOT)) {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(resolvedPath);
    const extension = path.extname(fileName).toLowerCase();
    response.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extension] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(content);
  } catch (error) {
    console.error("Static file read failed:", error);
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("The requested file could not be loaded.");
  }
}

async function handleRequest(request, response) {
  const requestUrl = new URL(request.url, "http://localhost");
  const incomingPath = requestUrl.pathname;

  if (request.method === "GET" && incomingPath === "/api/session") {
    const session = getSessionFromRequest(request);
    sendJson(response, 200, {
      authenticated: Boolean(session),
      username: session ? session.username : null,
      csrfToken: session ? session.csrfToken : null
    });
    return;
  }

  if (request.method === "POST" && incomingPath === "/api/login") {
    const parsedBody = await parseBody(request);
    const body = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody) ? parsedBody : {};
    const username = normalizeString(body.username || body["username"] || body.userName);
    const password = normalizeString(body.password || body["password"]);
    if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
      sendJson(response, 401, { error: "Invalid username or password." });
      return;
    }
    const session = createSession(username);
    setSessionCookies(response, request, session);
    sendJson(response, 200, { success: true, username, csrfToken: session.csrfToken });
    return;
  }

  const session = getSessionFromRequest(request);

  if (request.method === "POST" && incomingPath === "/api/logout") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    const csrfValid = requireCsrf(request, response, session);
    if (!csrfValid) {
      return;
    }
    appState.sessions.delete(session.id);
    clearSessionCookies(response);
    sendJson(response, 200, { success: true, message: "Logged out successfully." });
    return;
  }

  if (request.method === "GET" && incomingPath === "/api/records") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    sendJson(response, 200, { records: appState.records });
    return;
  }

  if (request.method === "POST" && incomingPath === "/api/records") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (!requireCsrf(request, response, session)) {
      return;
    }
    const parsedBody = await parseBody(request);
    const parsedData = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody) ? parsedBody : {};
    const result = validateRecordInput(parsedData, appState.records);
    if (result.error) {
      sendJson(response, 400, { error: result.error });
      return;
    }

    try {
      const saved = await saveRecord(result.record);
      sendJson(response, 201, { record: saved, message: "Record saved successfully." });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(response, statusCode, { error: error.message || "The record could not be saved." });
    }
    return;
  }

  if (request.method === "GET" && incomingPath === "/api/dashboard") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    sendJson(response, 200, buildDashboardSummary());
    return;
  }

  if (request.method === "GET" && incomingPath === "/api/reports") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    sendJson(response, 200, buildReportData());
    return;
  }

  if (request.method === "GET" && incomingPath === "/api/academic-insight") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    sendJson(response, 200, { warnings: computeAcademicWarnings(appState.records), insightConfig: appState.insightConfig });
    return;
  }

  if (request.method === "GET" && incomingPath === "/api/interventions") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    sendJson(response, 200, { interventions: appState.interventions });
    return;
  }

  if (request.method === "POST" && incomingPath === "/api/interventions") {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (!requireCsrf(request, response, session)) {
      return;
    }
    const parsedBody = await parseBody(request);
    const form = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody) ? parsedBody : {};
    const rollNumber = normalizeString(form.rollNumber || form["rollNumber"]).toUpperCase();
    const department = normalizeString(form.department || form["department"]);
    const subjectName = normalizeString(form.subjectName || form["subjectName"]);
    const interventionType = normalizeString(form.interventionType || form["interventionType"]);
    const notes = normalizeString(form.notes || form["notes"]);
    const followUpDate = normalizeString(form.followUpDate || form["followUpDate"]);
    const status = normalizeString(form.status || form["status"]) || "Open";

    if (!/^[A-Z0-9-]{3,30}$/.test(rollNumber) || !interventionType || !notes ||
        !["Open", "In Progress", "Completed"].includes(status) ||
        (followUpDate && !isValidDateOnly(followUpDate))) {
      sendJson(response, 400, { error: "Enter a valid roll number, intervention type, notes, status and follow-up date." });
      return;
    }

    const intervention = {
      id: randomUUID(),
      rollNumber,
      department,
      subjectName,
      interventionType,
      notes,
      followUpDate: followUpDate || null,
      status,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    try {
      const saved = await saveIntervention(intervention);
      sendJson(response, 201, { intervention: saved, message: "Support action saved successfully." });
    } catch (error) {
      console.error("Could not persist intervention.");
      sendJson(response, 500, { error: "The intervention could not be saved." });
    }
    return;
  }

  if (request.method === "PUT" && incomingPath.startsWith("/api/interventions/")) {
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (!requireCsrf(request, response, session)) {
      return;
    }
    const interventionId = incomingPath.split("/").pop();
    const parsedBody = await parseBody(request);
    const form = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody) ? parsedBody : {};
    const hasFollowUpDate = hasOwn(form, "followUpDate");
    const followUpDate = hasFollowUpDate ? normalizeString(form.followUpDate) : "";
    const update = { status: normalizeString(form.status || form["status"]) };
    const hasOutcome = hasOwn(form, "outcome") || hasOwn(form, "notes");
    if (!["Open", "In Progress", "Completed"].includes(update.status) ||
        (hasFollowUpDate && followUpDate && !isValidDateOnly(followUpDate))) {
      sendJson(response, 400, { error: "Enter a valid intervention status and follow-up date." });
      return;
    }
    if (hasFollowUpDate) {
      update.followUpDate = followUpDate || null;
    }
    if (hasOutcome) {
      update.outcome = normalizeString(form.outcome || form["outcome"] || form.notes || form["notes"]);
    }

    try {
      const saved = await updateIntervention(interventionId, update);
      if (!saved) {
        sendJson(response, 404, { error: "Intervention not found." });
        return;
      }
      sendJson(response, 200, { intervention: saved, message: "Intervention updated successfully." });
    } catch (error) {
      console.error("Could not update intervention.");
      sendJson(response, 500, { error: "The intervention could not be updated." });
    }
    return;
  }

  if (request.method === "GET") {
    if (requestUrl.pathname === "/") {
      await serveStaticFile(request, response, "index.html");
      return;
    }

    const fileName = requestUrl.pathname.replace(/^\/+/, "");
    const protectedPage = PROTECTED_FILES.has(fileName.split("/").pop());
    if (protectedPage && !session) {
      response.writeHead(302, { Location: "/index.html" });
      response.end();
      return;
    }

    await serveStaticFile(request, response, requestUrl.pathname);
    return;
  }

  if (request.method === "POST") {
    sendJson(response, 405, { error: "Method not allowed." }, { Allow: "GET, POST, PUT" });
    return;
  }

  response.writeHead(405, { Allow: "GET, POST, PUT", "Content-Type": "text/plain; charset=utf-8" });
  response.end("Method not allowed");
}

function createServer() {
  return http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      console.error("Request processing failed:", error);
      if (!response.headersSent) {
        const statusCode = error.statusCode || 500;
        sendJson(response, statusCode, {
          error: statusCode === 413 ? error.message : "The server could not process this request."
        });
      } else {
        response.destroy(error);
      }
    });
  });
}

async function startServer(port = APP_PORT) {
  await loadInitialData();
  const server = createServer();
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

if (require.main === module) {
  startServer().then((server) => {
    const address = server.address();
    console.log(`Student Record Management server running at http://localhost:${address.port}`);
  }).catch((error) => {
    console.error("Could not start the server:", error);
    process.exitCode = 1;
  });
}

module.exports = {
  appState,
  createServer,
  startServer,
  buildDashboardSummary,
  computeAcademicWarnings,
  validateRecordInput,
  loadInitialData,
  ADMIN_USERNAME,
  ADMIN_PASSWORD
};
