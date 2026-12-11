const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = __dirname;
let testRoot;
let serverProcess;
let baseUrl;
let cookieHeader = "";
let csrfToken = "";

async function startIsolatedServer() {
  const startScript = `require(${JSON.stringify(path.join(testRoot, "server.js"))})`
    + `.startServer(0).then((server) => console.log("LISTENING " + server.address().port))`
    + `.catch((error) => { console.error(error); process.exit(1); });`;
  serverProcess = spawn(process.execPath, ["-e", startScript], {
    cwd: testRoot,
    stdio: ["ignore", "pipe", "pipe"]
  });

  await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for the isolated server.")), 5000);
    serverProcess.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const match = output.match(/LISTENING (\d+)/);
      if (match) {
        clearTimeout(timeout);
        baseUrl = `http://127.0.0.1:${match[1]}`;
        resolve();
      }
    });
    serverProcess.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    serverProcess.once("exit", (code) => {
      if (!baseUrl) {
        clearTimeout(timeout);
        reject(new Error(`The isolated server exited before startup (code ${code}).`));
      }
    });
  });
}

async function stopIsolatedServer() {
  if (!serverProcess || serverProcess.exitCode !== null) {
    return;
  }
  const stopped = new Promise((resolve) => serverProcess.once("exit", resolve));
  serverProcess.kill();
  await stopped;
  serverProcess = null;
}

async function requestApi(route, { method = "GET", body, csrf = false } = {}) {
  const headers = { Accept: "application/json" };
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (csrf) {
    headers["X-CSRF-Token"] = csrfToken;
  }
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const contentType = response.headers.get("content-type") || "";
  const responseBody = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (route === "/api/login" && response.ok) {
    const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
    cookieHeader = cookies.join("; ");
  }
  return { status: response.status, body: responseBody };
}

async function addRecord(record) {
  return requestApi("/api/records", { method: "POST", body: record, csrf: true });
}

test.before(async () => {
  testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "student-record-phase4-"));
  await Promise.all([
    fs.copyFile(path.join(projectRoot, "server.js"), path.join(testRoot, "server.js")),
    fs.copyFile(path.join(projectRoot, "curriculum.json"), path.join(testRoot, "curriculum.json")),
    fs.copyFile(path.join(projectRoot, "index.html"), path.join(testRoot, "index.html")),
    fs.writeFile(path.join(testRoot, "records.json"), "[]\n", "utf8"),
    fs.writeFile(path.join(testRoot, "interventions.json"), "[]\n", "utf8")
  ]);
  await startIsolatedServer();
});

test.after(async () => {
  await stopIsolatedServer();
  if (testRoot) {
    await fs.rm(testRoot, { recursive: true, force: true });
  }
});

test("unauthenticated requests cannot read protected record data", async () => {
  const response = await requestApi("/api/records");
  assert.equal(response.status, 401);
  assert.match(response.body.error, /Authentication required/);

  const protectedPage = await fetch(`${baseUrl}/dashboard.html`, { redirect: "manual" });
  assert.equal(protectedPage.status, 302);
  assert.equal(protectedPage.headers.get("location"), "/index.html");
});

test("empty datasets return zeroed summaries and no subject averages", async () => {
  const loginPage = await fetch(`${baseUrl}/`);
  assert.equal(loginPage.status, 200);
  assert.doesNotMatch(await loginPage.text(), /admin123/);

  const login = await requestApi("/api/login", {
    method: "POST",
    body: { username: "admin", password: "admin123" }
  });
  assert.equal(login.status, 200);
  csrfToken = login.body.csrfToken;

  const [records, dashboard, reports] = await Promise.all([
    requestApi("/api/records"),
    requestApi("/api/dashboard"),
    requestApi("/api/reports")
  ]);
  assert.equal(records.body.records.length, 0);
  assert.equal(dashboard.body.totalStudents, 0);
  assert.equal(dashboard.body.totalAssessmentRecords, 0);
  assert.equal(dashboard.body.totalInterventions, 0);
  assert.equal(dashboard.body.averageMarks, "N/A");
  assert.deepEqual(dashboard.body.subjectWisePerformance, []);
  assert.equal(dashboard.body.overdueFollowUps, 0);
  assert.equal(reports.body.recordedStudents, 0);
  assert.ok(Object.values(reports.body.recordsByDepartment).every((count) => count === 0));
  assert.ok(reports.body.departmentReports.every((department) => department.assessmentRecords === 0));
  assert.equal(reports.body.interventionSummary.total, 0);
});

test("server validation rejects missing fields, invalid marks and invalid assessment dates", async () => {
  const missingCsrf = await requestApi("/api/records", {
    method: "POST",
    body: {},
    csrf: false
  });
  assert.equal(missingCsrf.status, 403);

  const missing = await addRecord({});
  assert.equal(missing.status, 400);

  const invalidMarks = await addRecord({
    studentName: "Test Student",
    rollNumber: "TST001",
    department: "CSE",
    semester: "1",
    subjectName: "Engineering Mathematics I",
    marks: "101"
  });
  assert.equal(invalidMarks.status, 400);
  assert.match(invalidMarks.body.error, /Marks must/);

  const invalidDate = await addRecord({
    studentName: "Test Student",
    rollNumber: "TST001",
    department: "CSE",
    semester: "1",
    subjectName: "Engineering Mathematics I",
    marks: "70",
    assessmentDate: "2026-02-31"
  });
  assert.equal(invalidDate.status, 400);
  assert.match(invalidDate.body.error, /Assessment date/);

  const malformed = await fetch(`${baseUrl}/api/records`, {
    method: "POST",
    headers: {
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
      "Content-Type": "application/json"
    },
    body: "{"
  });
  assert.equal(malformed.status, 400);
});

test("records persist and dashboard summaries use unique students and saved assessment data", async () => {
  const entries = [
    ["Ada Student", "TST001", 40, "2025-10-01"],
    ["Ada Student", "TST001", 40, "2025-10-02"],
    ["Ben Student", "TST002", 90, "2025-10-01"],
    ["Cy Student", "TST003", 90, "2025-10-01"],
    ["Cy Student", "TST003", 80, "2025-10-02"],
    ["Cy Student", "TST003", 70, "2025-10-03"]
  ];
  for (const [studentName, rollNumber, marks, assessmentDate] of entries) {
    const response = await addRecord({
      studentName,
      rollNumber,
      department: "CSE",
      semester: "1",
      subjectName: "Engineering Mathematics I",
      assessmentType: "Exam",
      assessmentDate,
      marks: String(marks)
    });
    assert.equal(response.status, 201, response.body.error);
  }

  const duplicate = await addRecord({
    studentName: "Ada Student",
    rollNumber: "TST001",
    department: "CSE",
    semester: "1",
    subjectName: "Engineering Mathematics I",
    assessmentType: "Exam",
    assessmentDate: "2025-10-01",
    marks: "40"
  });
  assert.equal(duplicate.status, 400);

  const conflictingRollNumber = await addRecord({
    studentName: "Different Student",
    rollNumber: "TST001",
    department: "CSE",
    semester: "1",
    subjectName: "Engineering Mathematics I",
    assessmentType: "Quiz",
    assessmentDate: "2025-10-10",
    marks: "40"
  });
  assert.equal(conflictingRollNumber.status, 400);

  const [recordResponse, dashboard, reports] = await Promise.all([
    requestApi("/api/records"),
    requestApi("/api/dashboard"),
    requestApi("/api/reports")
  ]);
  assert.equal(recordResponse.body.records.length, 6);
  assert.equal(dashboard.body.totalStudents, 3);
  assert.equal(dashboard.body.totalAssessmentRecords, 6);
  assert.equal(dashboard.body.subjectWisePerformance.length, 1);
  assert.equal(dashboard.body.subjectWisePerformance[0].count, 6);
  assert.equal(dashboard.body.subjectWisePerformance[0].averageMarks, "68.3");
  assert.equal(dashboard.body.studentsRequiringAcademicReview, 2);
  assert.equal(dashboard.body.studentsWithDecliningRecordedResults, 1);
  assert.ok(dashboard.body.warnings.some((warning) => warning.rule === "repeatedLowPerformance" && warning.rollNumber === "TST001"));
  assert.ok(dashboard.body.warnings.some((warning) => warning.rule === "decliningPerformance" && warning.rollNumber === "TST003"));
  assert.equal(reports.body.recordedStudents, 6);
  assert.equal(reports.body.recordsByDepartment.CSE, 6);
  const cseReport = reports.body.departmentReports.find((department) => department.department === "CSE");
  assert.equal(cseReport.assessmentRecords, 6);
  assert.equal(cseReport.uniqueStudents, 3);
  assert.equal(cseReport.averageMarks, "68.3");
});

test("single low marks are flagged while one-assessment history is not treated as a trend", async () => {
  const response = await addRecord({
    studentName: "Dee Student",
    rollNumber: "TST004",
    department: "CSE",
    semester: "1",
    subjectName: "Engineering Mathematics I",
    assessmentType: "Quiz",
    assessmentDate: "2025-11-01",
    marks: "45"
  });
  assert.equal(response.status, 201, response.body.error);

  const dashboard = await requestApi("/api/dashboard");
  assert.ok(dashboard.body.warnings.some((warning) => warning.rule === "lowLatestScore" && warning.rollNumber === "TST004"));
  assert.ok(!dashboard.body.warnings.some((warning) => warning.rule === "decliningPerformance" && warning.rollNumber === "TST004"));
  assert.equal(dashboard.body.totalStudents, 4);
  assert.equal(dashboard.body.totalAssessmentRecords, 7);
});

test("interventions validate dates and statuses, update safely, and calculate overdue follow-ups", async () => {
  const invalidDate = await requestApi("/api/interventions", {
    method: "POST",
    body: {
      rollNumber: "TST001",
      interventionType: "Advising",
      notes: "Check in",
      status: "Open",
      followUpDate: "2026-02-31"
    },
    csrf: true
  });
  assert.equal(invalidDate.status, 400);

  const overdue = await requestApi("/api/interventions", {
    method: "POST",
    body: {
      rollNumber: "TST001",
      interventionType: "Advising",
      notes: "Review progress",
      status: "Open",
      followUpDate: "2000-01-01"
    },
    csrf: true
  });
  assert.equal(overdue.status, 201, overdue.body.error);

  const completed = await requestApi("/api/interventions", {
    method: "POST",
    body: {
      rollNumber: "TST002",
      interventionType: "Meeting",
      notes: "Meeting completed",
      status: "Completed",
      followUpDate: "2000-01-01"
    },
    csrf: true
  });
  assert.equal(completed.status, 201, completed.body.error);

  const dueToday = await requestApi("/api/interventions", {
    method: "POST",
    body: {
      rollNumber: "TST003",
      interventionType: "Check-in",
      notes: "Due today",
      status: "In Progress",
      followUpDate: new Date().toISOString().slice(0, 10)
    },
    csrf: true
  });
  assert.equal(dueToday.status, 201, dueToday.body.error);

  const overdueId = overdue.body.intervention.id;
  const activeSummary = await requestApi("/api/dashboard");
  assert.equal(activeSummary.body.openInterventions, 2);
  assert.equal(activeSummary.body.completedInterventions, 1);
  assert.equal(activeSummary.body.overdueFollowUps, 1);

  const invalidStatus = await requestApi(`/api/interventions/${overdueId}`, {
    method: "PUT",
    body: { status: "Paused" },
    csrf: true
  });
  assert.equal(invalidStatus.status, 400);

  const invalidUpdateDate = await requestApi(`/api/interventions/${overdueId}`, {
    method: "PUT",
    body: { status: "In Progress", followUpDate: "not-a-date" },
    csrf: true
  });
  assert.equal(invalidUpdateDate.status, 400);

  const missingId = await requestApi("/api/interventions/not-a-real-id", {
    method: "PUT",
    body: { status: "Completed" },
    csrf: true
  });
  assert.equal(missingId.status, 404);

  const inProgress = await requestApi(`/api/interventions/${overdueId}`, {
    method: "PUT",
    body: { status: "In Progress" },
    csrf: true
  });
  assert.equal(inProgress.status, 200);
  assert.equal(inProgress.body.intervention.followUpDate, "2000-01-01");

  const reopened = await requestApi(`/api/interventions/${overdueId}`, {
    method: "PUT",
    body: { status: "Open" },
    csrf: true
  });
  assert.equal(reopened.status, 200);

  const completedUpdate = await requestApi(`/api/interventions/${overdueId}`, {
    method: "PUT",
    body: { status: "Completed" },
    csrf: true
  });
  assert.equal(completedUpdate.status, 200);

  const [dashboard, reports, list] = await Promise.all([
    requestApi("/api/dashboard"),
    requestApi("/api/reports"),
    requestApi("/api/interventions")
  ]);
  assert.equal(dashboard.body.openInterventions, 1);
  assert.equal(dashboard.body.completedInterventions, 2);
  assert.equal(dashboard.body.overdueFollowUps, 0);
  assert.equal(reports.body.completedInterventions, 2);
  assert.equal(reports.body.totalInterventions, 3);
  assert.equal(reports.body.interventionSummary.byStatus["In Progress"], 1);
  assert.equal(reports.body.interventionSummary.byType.find((item) => item.interventionType === "Advising").total, 1);
  const cseReport = reports.body.departmentReports.find((department) => department.department === "CSE");
  assert.equal(cseReport.totalInterventions, 3);
  assert.equal(cseReport.completedInterventions, 2);
  assert.equal(list.body.interventions.length, 3);
});

test("restarting the server reloads persisted records and interventions", async () => {
  await stopIsolatedServer();
  baseUrl = "";
  cookieHeader = "";
  csrfToken = "";
  await startIsolatedServer();

  const unauthorized = await requestApi("/api/records");
  assert.equal(unauthorized.status, 401);

  const login = await requestApi("/api/login", {
    method: "POST",
    body: { username: "admin", password: "admin123" }
  });
  assert.equal(login.status, 200);
  csrfToken = login.body.csrfToken;

  const [records, interventions, dashboard] = await Promise.all([
    requestApi("/api/records"),
    requestApi("/api/interventions"),
    requestApi("/api/dashboard")
  ]);
  assert.equal(records.body.records.length, 7);
  assert.equal(interventions.body.interventions.length, 3);
  assert.equal(dashboard.body.totalAssessmentRecords, 7);
  assert.equal(dashboard.body.completedInterventions, 2);
});

test("record filtering, searching and sorting compose without mutating source data", async () => {
  const source = await fs.readFile(path.join(projectRoot, "validate.js"), "utf8");
  const filters = {
    filterDepartment: "CSE",
    filterSemester: "1",
    filterSubject: "Engineering Mathematics I",
    recordSearch: "tst",
    recordSort: "marks-desc"
  };
  const context = {
    document: {
      addEventListener() {},
      getElementById: (id) => elements[id] || ({ value: filters[id] || "" })
    },
    console,
    Date,
    Number,
    String,
    Array,
    Object
  };
  const elements = {
    savedRecords: { innerHTML: "", querySelector: () => null },
    recordsMessage: { textContent: "" }
  };
  vm.runInNewContext(`${source}\nthis.filterRecords = getFilteredRecords; this.loadRecordList = loadSavedRecords;`, context);

  const records = [
    { rollNumber: "TST001", department: "CSE", semester: 1, subjectName: "Engineering Mathematics I", marks: 40, assessmentDate: "2025-10-01" },
    { rollNumber: "TST002", department: "CSE", semester: 1, subjectName: "Engineering Mathematics I", marks: 90, assessmentDate: "2025-10-02" },
    { rollNumber: "TST003", department: "CSE", semester: 2, subjectName: "Data Structures", marks: 99, assessmentDate: "2025-10-03" },
    { rollNumber: "TST004", department: "ISE", semester: 1, subjectName: "Engineering Mathematics I", marks: 100, assessmentDate: "2025-10-04" }
  ];
  const originalOrder = records.map((record) => record.rollNumber);
  const filtered = context.filterRecords(records);
  assert.deepEqual(Array.from(filtered, (record) => record.rollNumber), ["TST002", "TST001"]);
  assert.deepEqual(records.map((record) => record.rollNumber), originalOrder);

  filters.recordSearch = "no-such-student";
  assert.equal(context.filterRecords(records).length, 0);
  filters.recordSearch = "Engineering Mathematics";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST002", "TST001"]);
  filters.recordSearch = "TST001";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST001"]);
  filters.recordSearch = "";
  filters.recordSort = "date-asc";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST001", "TST002"]);

  records[0].studentName = "Zed";
  records[1].studentName = "Amy";
  filters.recordSearch = "Amy";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST002"]);
  filters.recordSearch = "";
  filters.recordSort = "student-asc";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST002", "TST001"]);
  filters.recordSort = "roll-asc";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST001", "TST002"]);
  filters.recordSort = "marks-asc";
  assert.deepEqual(Array.from(context.filterRecords(records), (record) => record.rollNumber), ["TST001", "TST002"]);

  context.apiRequest = async () => ({ records });
  filters.recordSort = "marks-desc";
  await context.loadRecordList();
  assert.equal(elements.recordsMessage.textContent, "Showing 2 of 4 records.");
  filters.recordSearch = "no-such-student";
  await context.loadRecordList();
  assert.equal(elements.recordsMessage.textContent, "Showing 0 of 4 records.");
  assert.match(elements.savedRecords.innerHTML, /No matching records/);

  const recordsWithMissingDate = [
    records[0],
    records[1],
    { rollNumber: "TST005", studentName: "Missing date", department: "CSE", semester: 1, subjectName: "Engineering Mathematics I", marks: 50 }
  ];
  context.apiRequest = async () => ({ records: recordsWithMissingDate });
  filters.recordSearch = "";
  filters.recordSort = "date-desc";
  await context.loadRecordList();
  assert.equal(elements.recordsMessage.textContent, "Showing 3 of 3 records.");
  assert.ok(elements.savedRecords.innerHTML.indexOf("TST005") > elements.savedRecords.innerHTML.indexOf("TST001"));
});
