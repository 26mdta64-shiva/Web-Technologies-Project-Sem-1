function getCookie(name) {
  const cookies = document.cookie ? document.cookie.split(";") : [];
  for (const cookie of cookies) {
    const [key, ...valueParts] = cookie.trim().split("=");
    if (key === name) {
      return decodeURIComponent(valueParts.join("="));
    }
  }
  return "";
}

function showMessage(element, message, type) {
  if (!element) {
    return;
  }
  element.textContent = message;
  element.className = `message ${type || ""}`.trim();
}

function setFieldError(fieldId, message) {
  const field = document.getElementById(fieldId);
  const errorBox = document.getElementById(`${fieldId}Error`);
  if (field) {
    field.setAttribute("aria-invalid", message ? "true" : "false");
  }
  if (errorBox) {
    errorBox.textContent = message || "";
    errorBox.classList.toggle("visible", Boolean(message));
  }
}

async function apiRequest(url, options = {}) {
  const requestOptions = {
    credentials: "same-origin",
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    }
  };

  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData) && !(options.body instanceof URLSearchParams)) {
    requestOptions.headers["Content-Type"] = requestOptions.headers["Content-Type"] || "application/json; charset=utf-8";
    requestOptions.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, requestOptions);
  const contentType = response.headers.get("content-type") || "";
  const result = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    throw new Error(typeof result === "object" && result && result.error ? result.error : "Request failed.");
  }

  return result;
}

async function ensureAuthenticated() {
  try {
    const session = await apiRequest("/api/session");
    if (!session.authenticated) {
      window.location.href = "index.html";
      return null;
    }
    return session;
  } catch (error) {
    window.location.href = "index.html";
    return null;
  }
}

function bindLogoutButton() {
  const logoutButtons = document.querySelectorAll("[data-logout]");
  logoutButtons.forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      button.disabled = true;
      try {
        await apiRequest("/api/logout", {
          method: "POST",
          headers: {
            "X-CSRF-Token": getCookie("csrfToken")
          }
        });
        window.location.href = "index.html";
      } catch (error) {
        button.disabled = false;
        showMessage(document.getElementById("logoutMessage") || document.querySelector(".message"), error.message, "error");
      }
    });
  });
}

function bindLoginForm() {
  const loginForm = document.getElementById("loginForm");
  const loginMessage = document.getElementById("loginMessage");
  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const submitButton = loginForm?.querySelector("button[type='submit']");

  if (!loginForm) {
    return;
  }

  loginForm.querySelectorAll("input").forEach((field) => {
    field.addEventListener("input", () => {
      setFieldError(field.id, "");
      if (loginMessage?.classList.contains("error")) {
        showMessage(loginMessage, "", "");
      }
    });
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const username = usernameInput.value.trim();
    const password = passwordInput.value.trim();

    setFieldError("username", username ? "" : "Username is required.");
    setFieldError("password", password ? "" : "Password is required.");

    if (!username || !password) {
      showMessage(loginMessage, "Please complete both fields before submitting.", "error");
      return;
    }

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Logging in...";
    }

    try {
      const response = await apiRequest("/api/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8"
        },
        body: { username, password }
      });
      showMessage(loginMessage, "Login successful. Redirecting to the dashboard...", "success");
      setTimeout(() => {
        window.location.href = "dashboard.html";
      }, 350);
    } catch (error) {
      showMessage(loginMessage, error.message || "Login failed.", "error");
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Login";
      }
    }
  });
}

function setSelectOptions(select, placeholder, values) {
  if (!select) {
    return;
  }
  select.innerHTML = "";
  const placeholderOption = document.createElement("option");
  placeholderOption.value = "";
  placeholderOption.textContent = placeholder;
  select.appendChild(placeholderOption);

  (values || []).forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderTable(records, emptyMessage, emptyTitle = "No matching records") {
  const tableContainer = document.getElementById("savedRecords");
  if (!tableContainer) {
    return;
  }

  if (!records || records.length === 0) {
    tableContainer.innerHTML = `<div class="empty-state"><strong>${escapeHtml(emptyTitle)}</strong>${escapeHtml(emptyMessage)}</div>`;
    return;
  }

  tableContainer.innerHTML = `
    <div class="table-scroll" role="region" aria-label="Student record results" tabindex="0">
      <table class="preview-table">
        <thead>
          <tr>
            <th>Student</th>
            <th>Roll</th>
            <th>Department</th>
            <th>Semester</th>
            <th>Subject</th>
            <th>Assessment</th>
            <th>Marks</th>
            <th>Email</th>
            <th>Saved</th>
          </tr>
        </thead>
        <tbody>
          ${records.map((record) => `
            <tr>
              <td>${escapeHtml(record.studentName)}</td>
              <td>${escapeHtml(record.rollNumber)}</td>
              <td>${escapeHtml(record.department)}</td>
              <td>${escapeHtml(String(record.semester))}</td>
              <td>${escapeHtml(record.subjectName)}</td>
              <td>${escapeHtml(record.assessmentType || "Assessment")}</td>
              <td>${escapeHtml(String(record.marks))}</td>
              <td>${escapeHtml(record.email || "Not provided")}</td>
              <td>${escapeHtml(new Date(record.createdAt).toLocaleString())}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function getFilteredRecords(records) {
  const filterDepartment = document.getElementById("filterDepartment")?.value || "";
  const filterSemester = document.getElementById("filterSemester")?.value || "";
  const filterSubject = document.getElementById("filterSubject")?.value || "";
  const searchTerm = (document.getElementById("recordSearch")?.value || "").trim().toLocaleLowerCase();
  const sortOrder = document.getElementById("recordSort")?.value || "date-desc";

  const filteredRecords = records.filter((record) => {
    const matchesDepartment = !filterDepartment || record.department === filterDepartment;
    const matchesSemester = !filterSemester || String(record.semester) === filterSemester;
    const matchesSubject = !filterSubject || record.subjectName === filterSubject;
    const searchableText = [
      record.studentName,
      record.rollNumber,
      record.department,
      record.semester,
      record.subjectName,
      record.assessmentType,
      record.email,
      record.assessmentDate,
      record.createdAt
    ].join(" ").toLocaleLowerCase();
    return matchesDepartment && matchesSemester && matchesSubject &&
      (!searchTerm || searchableText.includes(searchTerm));
  });

  const sorters = {
    "date-desc": (left, right) => compareRecordDates(left, right, -1),
    "date-asc": (left, right) => compareRecordDates(left, right, 1),
    "student-asc": (left, right) => String(left.studentName || "").localeCompare(String(right.studentName || "")),
    "roll-asc": (left, right) => String(left.rollNumber || "").localeCompare(String(right.rollNumber || "")),
    "marks-desc": (left, right) => Number(right.marks || 0) - Number(left.marks || 0),
    "marks-asc": (left, right) => Number(left.marks || 0) - Number(right.marks || 0)
  };
  return filteredRecords.sort(sorters[sortOrder] || sorters["date-desc"]);
}

function compareRecordDates(left, right, direction) {
  const getTimestamp = (record) => {
    const value = record.assessmentDate || record.createdAt;
    const timestamp = value ? Date.parse(value) : Number.NaN;
    return Number.isNaN(timestamp) ? null : timestamp;
  };
  const leftDate = getTimestamp(left);
  const rightDate = getTimestamp(right);
  if (leftDate === null || rightDate === null) {
    if (leftDate === rightDate) {
      return 0;
    }
    return leftDate === null ? 1 : -1;
  }
  return (leftDate - rightDate) * direction;
}

async function loadSavedRecords() {
  const tableContainer = document.getElementById("savedRecords");
  const message = document.getElementById("recordsMessage");
  if (tableContainer) {
    tableContainer.innerHTML = '<div class="loading-state" role="status"><span class="spinner" aria-hidden="true"></span>Loading student records...</div>';
  }
  if (message) {
    message.textContent = "Loading saved records...";
  }

  try {
    const results = await apiRequest("/api/records");
    const records = results.records || [];
    const visibleRecords = getFilteredRecords(records);
    if (message) {
      message.textContent = `Showing ${visibleRecords.length} of ${records.length} records.`;
    }
    const hasNoRecords = records.length === 0;
    renderTable(
      visibleRecords,
      hasNoRecords ? "Records will appear here once saved." : "No student records match the current filters.",
      hasNoRecords ? "No records yet" : "No matching records"
    );
  } catch (error) {
    if (message) {
      message.textContent = "Saved records could not be loaded.";
    }
    if (tableContainer) {
      tableContainer.innerHTML = `
        <div class="alert alert-error" role="alert">
          <strong>Unable to load records</strong>
          <p>Check your connection and try again.</p>
          <button type="button" class="btn btn-secondary btn-small" data-retry-records>Retry</button>
        </div>
      `;
      tableContainer.querySelector("[data-retry-records]")?.addEventListener("click", loadSavedRecords, { once: true });
    }
  }
}

function bindRecordForm() {
  const studentForm = document.getElementById("studentForm");
  const departmentSelect = document.getElementById("department");
  const semesterSelect = document.getElementById("semester");
  const subjectSelect = document.getElementById("subjectName");
  const formMessage = document.getElementById("formMessage");
  const previewSection = document.getElementById("previewSection");
  let curriculum = null;

  const updateDepartmentOptions = (data) => {
    curriculum = data;
    const departments = Object.keys(data || {});
    setSelectOptions(departmentSelect, "Select department", departments);
    departmentSelect.disabled = false;
  };

  departmentSelect?.addEventListener("change", () => {
    const selectedDepartment = departmentSelect.value;
    const semesters = curriculum && selectedDepartment ? Object.keys(curriculum[selectedDepartment] || {}) : [];
    setSelectOptions(semesterSelect, "Select semester", semesters);
    semesterSelect.disabled = !selectedDepartment;
    setSelectOptions(subjectSelect, "Select subject", []);
    subjectSelect.disabled = true;
  });

  semesterSelect?.addEventListener("change", () => {
    const selectedDepartment = departmentSelect.value;
    const selectedSemester = semesterSelect.value;
    const subjects = curriculum && selectedDepartment && selectedSemester ? curriculum[selectedDepartment][selectedSemester] || [] : [];
    setSelectOptions(subjectSelect, "Select subject", subjects);
    subjectSelect.disabled = !selectedSemester;
  });

  studentForm?.addEventListener("reset", () => {
    if (formMessage) {
      showMessage(formMessage, "", "");
    }
    if (previewSection) {
      previewSection.classList.add("hidden");
    }
    studentForm.querySelectorAll("input, select, textarea").forEach((field) => {
      setFieldError(field.id, "");
    });
    setTimeout(() => {
      setSelectOptions(semesterSelect, "Select department first", []);
      semesterSelect.disabled = true;
      setSelectOptions(subjectSelect, "Select semester first", []);
      subjectSelect.disabled = true;
    }, 0);
  });

  studentForm?.querySelectorAll("input, select, textarea").forEach((field) => {
    const eventName = field.tagName === "SELECT" ? "change" : "input";
    field.addEventListener(eventName, () => {
      setFieldError(field.id, "");
      if (formMessage?.classList.contains("error")) {
        showMessage(formMessage, "", "");
      }
    });
  });

  studentForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(studentForm).entries());
    const messageTarget = document.getElementById("formMessage");
    const preview = document.getElementById("recordPreview");

    if (!curriculum) {
      showMessage(messageTarget, "Subject options are still loading. Please refresh and try again.", "error");
      return;
    }

    const studentName = (payload.studentName || "").trim();
    const rollNumber = (payload.rollNumber || "").trim();
    const department = payload.department || "";
    const semester = payload.semester || "";
    const subjectName = payload.subjectName || "";
    const marks = payload.marks || "";
    const email = payload.email || "";
    const assessmentDate = payload.assessmentDate || "";
    const allowedAssessmentTypes = new Set([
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
    const assessmentType = allowedAssessmentTypes.has(payload.assessmentType || "") ? payload.assessmentType : "Assessment";

    setFieldError("studentName", studentName ? "" : "Student name is required.");
    setFieldError("rollNumber", rollNumber ? "" : "Roll number is required.");
    setFieldError("department", department ? "" : "Department is required.");
    setFieldError("semester", semester ? "" : "Semester is required.");
    setFieldError("subjectName", subjectName ? "" : "Subject is required.");
    setFieldError("marks", marks ? "" : "Marks are required.");
    setFieldError("email", "");

    if (!studentName || !rollNumber || !department || !semester || !subjectName || !marks) {
      showMessage(messageTarget, "Please complete all required fields.", "error");
      return;
    }

    if (!/^[\p{L}][\p{L}\p{M}'’ .\-]*$/u.test(studentName)) {
      setFieldError("studentName", "Use a valid name with letters, spaces, apostrophes or hyphens.");
      showMessage(messageTarget, "Student name needs correction.", "error");
      return;
    }

    if (!/^[A-Z0-9-]+$/i.test(rollNumber) || rollNumber.length < 3 || rollNumber.length > 30) {
      setFieldError("rollNumber", "Roll number must be 3-30 characters and contain only letters, numbers or hyphens.");
      showMessage(messageTarget, "Roll number requires correction.", "error");
      return;
    }

    if (!curriculum[department] || !curriculum[department][semester] || !curriculum[department][semester].includes(subjectName)) {
      setFieldError("subjectName", "This subject is not valid for the selected department and semester.");
      showMessage(messageTarget, "Department, semester and subject combination is invalid.", "error");
      return;
    }

    if (!/^\d+$/.test(String(marks)) || Number(marks) < 0 || Number(marks) > 100) {
      setFieldError("marks", "Marks must be a whole number from 0 to 100.");
      showMessage(messageTarget, "Marks must be between 0 and 100.", "error");
      return;
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError("email", "Enter a valid email address.");
      showMessage(messageTarget, "Email must be valid when supplied.", "error");
      return;
    }

    if (assessmentDate && Number.isNaN(new Date(assessmentDate).getTime())) {
      setFieldError("assessmentDate", "Assessment date must be valid.");
      showMessage(messageTarget, "Assessment date is invalid.", "error");
      return;
    }

    showMessage(messageTarget, "Saving record...", "");
    const submitButton = studentForm.querySelector("button[type='submit']");
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Saving...";
    }

    try {
      const response = await apiRequest("/api/records", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          "X-CSRF-Token": getCookie("csrfToken")
        },
        body: new URLSearchParams({
          studentName,
          rollNumber,
          department,
          semester,
          subjectName,
          marks,
          email,
          assessmentType,
          assessmentDate
        }).toString()
      });

      if (preview) {
        preview.innerHTML = `
          <table class="preview-table">
            <tr><th>Student Name</th><td>${escapeHtml(response.record.studentName)}</td></tr>
            <tr><th>Roll Number</th><td>${escapeHtml(response.record.rollNumber)}</td></tr>
            <tr><th>Department</th><td>${escapeHtml(response.record.department)}</td></tr>
            <tr><th>Semester</th><td>${escapeHtml(String(response.record.semester))}</td></tr>
            <tr><th>Subject</th><td>${escapeHtml(response.record.subjectName)}</td></tr>
            <tr><th>Assessment</th><td>${escapeHtml(response.record.assessmentType || "Assessment")}</td></tr>
            <tr><th>Marks</th><td>${escapeHtml(String(response.record.marks))}</td></tr>
            <tr><th>Email</th><td>${escapeHtml(response.record.email || "Not entered")}</td></tr>
          </table>
        `;
      }
      previewSection?.classList.remove("hidden");
      await loadSavedRecords();
      studentForm.reset();
      showMessage(messageTarget, response.message || "Record saved successfully.", "success");
      previewSection?.classList.remove("hidden");
    } catch (error) {
      showMessage(messageTarget, error.message, "error");
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Save Student Record";
      }
    }
  });

  fetch("/curriculum.json")
    .then((response) => response.json())
    .then(updateDepartmentOptions)
    .catch(() => {
      if (formMessage) {
        showMessage(formMessage, "Curriculum could not be loaded. Start the server and try again.", "error");
      }
    });

  if (document.getElementById("recordsMessage")) {
    loadSavedRecords().catch(() => {
      const target = document.getElementById("recordsMessage");
      if (target) {
        target.textContent = "Saved records could not be loaded.";
      }
    });
  }
}

async function renderDashboard() {
  const summary = await apiRequest("/api/dashboard");
  const metricBlocks = document.querySelectorAll("[data-metric]");
  const map = {
    totalStudents: summary.totalStudents,
    totalAssessmentRecords: summary.totalAssessmentRecords,
    averageMarks: summary.averageMarks,
    studentsRequiringAcademicReview: summary.studentsRequiringAcademicReview,
    subjectWisePerformance: summary.subjectWisePerformance.length,
    studentsWithDecliningRecordedResults: summary.studentsWithDecliningRecordedResults,
    totalInterventions: summary.totalInterventions,
    openInterventions: summary.openInterventions,
    completedInterventions: summary.completedInterventions,
    overdueFollowUps: summary.overdueFollowUps
  };

  metricBlocks.forEach((block) => {
    const key = block.getAttribute("data-metric");
    if (key && Object.prototype.hasOwnProperty.call(map, key)) {
      block.textContent = map[key];
    }
  });

  const table = document.getElementById("subjectPerformanceTable");
  const chart = document.getElementById("performanceChart");
  if (chart) {
    if (!summary.subjectWisePerformance.length) {
      chart.innerHTML = '<div class="empty-state"><strong>No assessment data yet</strong>Subject performance will appear here after records have been saved.</div>';
    } else {
      chart.innerHTML = summary.subjectWisePerformance
        .slice()
        .sort((left, right) => Number(right.averageMarks) - Number(left.averageMarks))
        .map((item) => {
          const parsedAverage = Number(item.averageMarks);
          const average = Number.isFinite(parsedAverage) ? Math.max(0, Math.min(100, parsedAverage)) : 0;
          const averageLabel = Number.isFinite(parsedAverage) ? `${item.averageMarks}%` : "N/A";
          return `
            <div class="chart-row">
              <span class="chart-label" title="${escapeHtml(`${item.department} · ${item.subjectName}`)}">${escapeHtml(`${item.department} · ${item.subjectName}`)}</span>
              <span class="chart-track" role="img" aria-label="${escapeHtml(`${item.subjectName}: ${averageLabel} average marks`)}">
                <span class="chart-bar" style="display:block;width:${average}%"></span>
              </span>
              <span class="chart-value">${escapeHtml(averageLabel)}</span>
            </div>
          `;
        }).join("");
    }
  }
  if (table) {
    if (!summary.subjectWisePerformance.length) {
      table.innerHTML = "<tr><td colspan='4'>No subject performance data is available yet.</td></tr>";
      return;
    }
    table.innerHTML = summary.subjectWisePerformance.map((item) => `
      <tr>
        <td>${escapeHtml(item.department)}</td>
        <td>${escapeHtml(item.subjectName)}</td>
        <td>${escapeHtml(String(item.count))}</td>
        <td>${escapeHtml(String(item.averageMarks))}</td>
      </tr>
    `).join("");
  }
}

async function renderAcademicInsight() {
  const insight = await apiRequest("/api/academic-insight");
  const warnings = insight.warnings || [];
  const list = document.getElementById("academicInsightsList");
  if (!list) {
    return;
  }

  if (!warnings.length) {
    list.innerHTML = "<p class='empty-state'>No academic review rules are currently triggered.</p>";
    return;
  }

  list.innerHTML = warnings.map((warning) => `
    <article class="alert-box">
      <h3>${escapeHtml(warning.studentName)} (${escapeHtml(warning.rollNumber)})</h3>
      <p><strong>Subject:</strong> ${escapeHtml(warning.subjectName)} | <strong>Department:</strong> ${escapeHtml(warning.department)}</p>
      <p><strong>Rule triggered:</strong> ${escapeHtml(warning.reason)}</p>
      <p><strong>Scores used:</strong> ${warning.scores ? warning.scores.map((score) => `${score.score} (${score.date || "date unavailable"})`).join(", ") : "No scores recorded"}</p>
      <p><strong>Relevant assessment:</strong> ${escapeHtml(warning.assessmentDate || "Assessment date unavailable")}</p>
      <p><strong>Faculty action required:</strong> ${warning.facultyReviewRequired ? "Yes" : "No"}</p>
    </article>
  `).join("");
}

async function renderInterventions() {
  const response = await apiRequest("/api/interventions");
  const interventions = response.interventions || [];
  const table = document.getElementById("interventionTable");
  if (!table) {
    return;
  }

  if (!interventions.length) {
    table.innerHTML = "<tr><td colspan='7'>No interventions recorded yet.</td></tr>";
    return;
  }

  table.innerHTML = interventions.map((intervention) => {
    const status = intervention.status || "Open";
    const statuses = ["Open", "In Progress", "Completed"];
    return `
      <tr>
        <td>${escapeHtml(intervention.rollNumber)}</td>
        <td>${escapeHtml(intervention.subjectName || "General")}</td>
        <td>${escapeHtml(intervention.interventionType)}</td>
        <td>${escapeHtml(intervention.notes)}</td>
        <td>
          <select data-intervention-status data-id="${escapeHtml(intervention.id)}" aria-label="Status for ${escapeHtml(intervention.rollNumber)}">
            ${statuses.map((option) => `<option value="${option}"${option === status ? " selected" : ""}>${option}</option>`).join("")}
          </select>
        </td>
        <td>${escapeHtml(intervention.followUpDate || "Not scheduled")}</td>
        <td><button class="btn btn-small" data-action="update-status" data-id="${escapeHtml(intervention.id)}">Save status</button></td>
      </tr>
    `;
  }).join("");

  table.querySelectorAll("[data-action='update-status']").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.getAttribute("data-id");
      const row = button.closest("tr");
      const statusSelect = row?.querySelector("[data-intervention-status]");
      if (!id || !statusSelect) {
        return;
      }
      button.disabled = true;
      button.textContent = "Updating...";
      try {
        await apiRequest(`/api/interventions/${id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "X-CSRF-Token": getCookie("csrfToken")
          },
          body: {
            status: statusSelect.value
          }
        });
        await Promise.all([renderInterventions(), renderReports()]);
        showMessage(document.getElementById("interventionMessage"), "Intervention status updated.", "success");
      } catch (error) {
        showMessage(document.getElementById("interventionMessage"), error.message, "error");
        button.disabled = false;
        button.textContent = "Save status";
      }
    });
  });
}

function bindInterventionForm() {
  const form = document.getElementById("interventionForm");
  if (!form) {
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(form).entries());
    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Saving...";
    }
    try {
      await apiRequest("/api/interventions", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          "X-CSRF-Token": getCookie("csrfToken")
        },
        body: new URLSearchParams(payload).toString()
      });
      form.reset();
      await Promise.all([renderInterventions(), renderReports()]);
      const message = document.getElementById("interventionMessage");
      if (message) {
        showMessage(message, "Support action saved successfully.", "success");
      }
    } catch (error) {
      const message = document.getElementById("interventionMessage");
      if (message) {
        showMessage(message, error.message, "error");
      }
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Save Support Action";
      }
    }
  });
}

async function renderReports() {
  const report = await apiRequest("/api/reports");
  const summary = document.getElementById("reportSummary");
  if (summary) {
    summary.innerHTML = `
      <div class="metric-card"><strong>${escapeHtml(String(report.totalStudents))}</strong><span>Unique students</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.totalAssessmentRecords))}</strong><span>Total assessments</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.averageMarks))}</strong><span>Average marks</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.studentsRequiringAcademicReview))}</strong><span>Students needing review</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.studentsWithDecliningRecordedResults))}</strong><span>Students with declining trends</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.totalInterventions))}</strong><span>Total interventions</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.openInterventions))}</strong><span>Active interventions</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.completedInterventions))}</strong><span>Completed interventions</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.overdueFollowUps))}</strong><span>Overdue follow-ups</span></div>
    `;
  }
  const departmentTable = document.getElementById("departmentRecordsTable");
  if (departmentTable) {
    const departments = report.departmentReports || [];
    departmentTable.innerHTML = departments.length
      ? departments.map((department) => `
        <tr>
          <td>${escapeHtml(department.department)}</td>
          <td>${escapeHtml(String(department.assessmentRecords))}</td>
          <td>${escapeHtml(String(department.uniqueStudents))}</td>
          <td>${escapeHtml(String(department.averageMarks))}</td>
          <td>${escapeHtml(String(department.totalInterventions))}</td>
          <td>${escapeHtml(String(department.openInterventions))}</td>
          <td>${escapeHtml(String(department.completedInterventions))}</td>
          <td>${escapeHtml(String(department.overdueFollowUps))}</td>
        </tr>
      `).join("")
      : "<tr><td colspan='8'>No department data is available.</td></tr>";
  }

  const interventionSummary = report.interventionSummary || { total: 0, byStatus: {}, byType: [] };
  const statusSummary = interventionSummary.byStatus || {};
  const interventionCards = document.getElementById("interventionSummaryCards");
  if (interventionCards) {
    interventionCards.innerHTML = `
      <div class="metric-card"><strong>${escapeHtml(String(interventionSummary.total || 0))}</strong><span>Total interventions</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(statusSummary.Open || 0))}</strong><span>Open</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(statusSummary["In Progress"] || 0))}</strong><span>In progress</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(statusSummary.Completed || 0))}</strong><span>Completed</span></div>
      <div class="metric-card"><strong>${escapeHtml(String(report.overdueFollowUps))}</strong><span>Overdue follow-ups</span></div>
    `;
  }

  const interventionTypeTable = document.getElementById("interventionTypeTable");
  if (interventionTypeTable) {
    const types = interventionSummary.byType || [];
    interventionTypeTable.innerHTML = types.length
      ? types.map((item) => `
        <tr>
          <td>${escapeHtml(item.interventionType)}</td>
          <td>${escapeHtml(String(item.total))}</td>
          <td>${escapeHtml(String(item.byStatus.Open || 0))}</td>
          <td>${escapeHtml(String(item.byStatus["In Progress"] || 0))}</td>
          <td>${escapeHtml(String(item.byStatus.Completed || 0))}</td>
        </tr>
      `).join("")
      : "<tr><td colspan='5'>No intervention data is available yet.</td></tr>";
  }
}

async function initializeViewRecordsFilters() {
  const departmentSelect = document.getElementById("filterDepartment");
  const semesterSelect = document.getElementById("filterSemester");
  const subjectSelect = document.getElementById("filterSubject");
  const clearButton = document.getElementById("clearFilters");
  const curriculumResponse = await fetch("/curriculum.json");
  const curriculum = await curriculumResponse.json();

  const updateFilterDepartments = () => {
    const departments = Object.keys(curriculum || {});
    setSelectOptions(departmentSelect, "All departments", departments);
  };

  departmentSelect?.addEventListener("change", async () => {
    const selectedDepartment = departmentSelect.value;
    if (!selectedDepartment) {
      semesterSelect.disabled = true;
      subjectSelect.disabled = true;
      setSelectOptions(semesterSelect, "All semesters", []);
      setSelectOptions(subjectSelect, "All subjects", []);
      await loadSavedRecords();
      return;
    }

    const semesters = Object.keys(curriculum[selectedDepartment] || {});
    setSelectOptions(semesterSelect, "All semesters", semesters);
    semesterSelect.disabled = false;
    setSelectOptions(subjectSelect, "All subjects", []);
    subjectSelect.disabled = true;
    await loadSavedRecords();
  });

  semesterSelect?.addEventListener("change", async () => {
    const selectedDepartment = departmentSelect.value;
    const selectedSemester = semesterSelect.value;
    if (!selectedDepartment || !selectedSemester) {
      setSelectOptions(subjectSelect, "All subjects", []);
      subjectSelect.disabled = true;
      await loadSavedRecords();
      return;
    }
    const subjects = curriculum[selectedDepartment][selectedSemester] || [];
    setSelectOptions(subjectSelect, "All subjects", subjects);
    subjectSelect.disabled = false;
    await loadSavedRecords();
  });

  subjectSelect?.addEventListener("change", () => {
    loadSavedRecords();
  });

  document.getElementById("recordSearch")?.addEventListener("input", () => {
    loadSavedRecords();
  });

  document.getElementById("recordSort")?.addEventListener("change", () => {
    loadSavedRecords();
  });

  clearButton?.addEventListener("click", async () => {
    departmentSelect.value = "";
    semesterSelect.value = "";
    subjectSelect.value = "";
    setSelectOptions(semesterSelect, "All semesters", []);
    setSelectOptions(subjectSelect, "All subjects", []);
    semesterSelect.disabled = true;
    subjectSelect.disabled = true;
    await loadSavedRecords();
  });

  updateFilterDepartments();
}

async function initializeProtectedPage() {
  const session = await ensureAuthenticated();
  if (!session) {
    return;
  }

  if (document.body.dataset.page === "dashboard") {
    await renderDashboard();
  }

  if (document.body.dataset.page === "academic-insight") {
    await renderAcademicInsight();
  }

  if (document.body.dataset.page === "reports") {
    bindInterventionForm();
    await renderInterventions();
    await renderReports();
  }

  if (document.body.dataset.page === "add-record") {
    bindRecordForm();
  }

  if (document.body.dataset.page === "view-records") {
    await initializeViewRecordsFilters();
    await loadSavedRecords();
  }

  if (document.body.dataset.page === "interventions") {
    bindInterventionForm();
    await renderInterventions();
  }

  bindLogoutButton();
}

function reportPageError(error) {
  const main = document.querySelector(".page-container");
  if (!main) {
    return;
  }
  const notice = document.createElement("div");
  notice.className = "alert alert-error";
  notice.setAttribute("role", "alert");
  notice.textContent = `This page could not load its data. ${error.message || "Please try again."}`;
  main.prepend(notice);
}

document.addEventListener("DOMContentLoaded", () => {
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    bindLoginForm();
    return;
  }

  if (document.body.dataset.requiresAuth === "true") {
    initializeProtectedPage().catch(reportPageError);
  }
});
