const DATA_START = "2011-06-06";
const DATA_END = "2026-06-06";

let allRows = Array.isArray(window.SHENZHEN_TRANSACTION_DATA) ? window.SHENZHEN_TRANSACTION_DATA : [];
let filteredRows = [];
let sortState = { key: "transaction_date", direction: "desc" };
const metricAnimationState = new WeakMap();

const elements = {
  search: document.getElementById("communitySearch"),
  period: document.getElementById("periodSelect"),
  startDate: document.getElementById("startDate"),
  endDate: document.getElementById("endDate"),
  district: document.getElementById("districtSelect"),
  area: document.getElementById("areaSelect"),
  csvInput: document.getElementById("csvInput"),
  exportCsv: document.getElementById("exportCsvButton"),
  tableBody: document.querySelector("#transactionsTable tbody"),
  tableSummary: document.getElementById("tableSummary"),
  metrics: {
    count: document.getElementById("metricCount"),
    medianUnit: document.getElementById("metricMedianUnit"),
    medianTotal: document.getElementById("metricMedianTotal"),
    anomalies: document.getElementById("metricAnomalies")
  }
};

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(number) ? number : null;
}

function normalizeRow(row) {
  return {
    community_name: row.community_name || row["小区名称"] || "",
    city: row.city || row["所在城市"] || "深圳",
    district: row.district || row["行政区"] || "",
    business_area: row.business_area || row["板块/商圈"] || row["商圈"] || "",
    transaction_date: row.transaction_date || row["成交日期"] || "",
    total_price_wan: toNumber(row.total_price_wan ?? row["成交总价"]),
    unit_price_yuan_m2: toNumber(row.unit_price_yuan_m2 ?? row["成交单价"]),
    building_area_m2: toNumber(row.building_area_m2 ?? row["建筑面积"]),
    layout: row.layout || row["户型"] || "",
    floor: row.floor || row["楼层"] || "",
    build_year: toNumber(row.build_year ?? row["建成年代"]),
    source_site: row.source_site || row["数据来源"] || "",
    source_url: row.source_url || row["原始链接"] || "",
    collected_at: row.collected_at || row["采集时间"] || "",
    anomaly_flags: row.anomaly_flags || row["异常标记"] || ""
  };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  if (rows.length < 2) return [];
  const headers = rows[0].map((header) => header.trim().replace(/^\uFEFF/, ""));
  return rows.slice(1).map((values) => {
    const record = {};
    headers.forEach((header, index) => {
      record[header] = values[index] ?? "";
    });
    return normalizeRow(record);
  });
}

function addYears(date, years) {
  const next = new Date(date);
  next.setFullYear(next.getFullYear() + years);
  return next;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function updatePeriodDates() {
  if (elements.period.value === "custom") return;
  const years = Number(elements.period.value);
  const end = new Date(`${DATA_END}T00:00:00`);
  const start = addYears(end, -years);
  elements.startDate.value = isoDate(start);
  elements.endDate.value = DATA_END;
}

function uniqueValues(rows, key) {
  return [...new Set(rows.map((row) => row[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function setOptions(select, values, keepValue) {
  const current = keepValue ? select.value : "";
  select.innerHTML = '<option value="">全部</option>';
  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });
  if (values.includes(current)) select.value = current;
}

function refreshFilterOptions() {
  setOptions(elements.district, uniqueValues(allRows, "district"), true);
  const scoped = elements.district.value
    ? allRows.filter((row) => row.district === elements.district.value)
    : allRows;
  setOptions(elements.area, uniqueValues(scoped, "business_area"), true);
}

function rowInDateRange(row, start, end) {
  if (!row.transaction_date) return true;
  return row.transaction_date >= start && row.transaction_date <= end;
}

function applyFilters() {
  const keyword = elements.search.value.trim().toLowerCase();
  const start = elements.startDate.value || DATA_START;
  const end = elements.endDate.value || DATA_END;
  filteredRows = allRows.filter((row) => {
    if (keyword && !row.community_name.toLowerCase().includes(keyword)) return false;
    if (elements.district.value && row.district !== elements.district.value) return false;
    if (elements.area.value && row.business_area !== elements.area.value) return false;
    return rowInDateRange(row, start, end);
  });
  render();
}

function median(values) {
  const clean = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2;
}

function monthKey(date) {
  return date ? date.slice(0, 7) : "";
}

function groupByMonth(rows, field, aggregate) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = monthKey(row.transaction_date);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row[field]);
  });
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, values]) => ({
    label,
    value: aggregate(values)
  }));
}

function groupCountByMonth(rows) {
  const counts = new Map();
  rows.forEach((row) => {
    const key = monthKey(row.transaction_date);
    if (!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, value]) => ({ label, value }));
}

function groupCommunityCompare(rows) {
  const groups = new Map();
  rows.forEach((row) => {
    if (!row.community_name || !Number.isFinite(row.unit_price_yuan_m2)) return;
    if (!groups.has(row.community_name)) groups.set(row.community_name, []);
    groups.get(row.community_name).push(row.unit_price_yuan_m2);
  });
  return [...groups.entries()]
    .map(([label, values]) => ({ label, value: median(values) }))
    .filter((item) => Number.isFinite(item.value))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);
}

function formatNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return "-";
  return value.toLocaleString("zh-CN", { maximumFractionDigits: digits });
}

function setMetricNumber(element, value, suffix = "", digits = 0) {
  if (!Number.isFinite(value)) {
    element.textContent = "-";
    metricAnimationState.set(element, 0);
    return;
  }
  const from = metricAnimationState.get(element) ?? value;
  const to = value;
  metricAnimationState.set(element, to);
  const start = performance.now();
  const duration = 520;
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  function tick(now) {
    const progress = Math.min(1, (now - start) / duration);
    const current = from + (to - from) * easeOut(progress);
    element.textContent = `${formatNumber(current, digits)}${suffix}`;
    if (progress < 1) requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

function drawChart(canvasId, data, options = {}) {
  const canvas = document.getElementById(canvasId);
  canvas.classList.remove("chart-refresh");
  void canvas.offsetWidth;
  canvas.classList.add("chart-refresh");
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const cssWidth = Math.max(320, rect.width);
  const cssHeight = Number(canvas.getAttribute("height")) || 260;
  canvas.width = cssWidth * dpr;
  canvas.height = cssHeight * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const width = cssWidth;
  const height = cssHeight;
  ctx.clearRect(0, 0, width, height);
  const padding = { left: 58, right: 18, top: 20, bottom: 42 };
  const values = data.map((item) => item.value).filter((value) => Number.isFinite(value));
  if (!values.length) {
    ctx.fillStyle = "#657586";
    ctx.textAlign = "center";
    ctx.fillText("暂无数据", width / 2, height / 2);
    return;
  }
  const min = options.zero ? 0 : Math.min(...values) * 0.92;
  const max = Math.max(...values) * 1.08;
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const xFor = (index) => padding.left + (data.length === 1 ? plotWidth / 2 : (plotWidth * index) / (data.length - 1));
  const yFor = (value) => padding.top + plotHeight - ((value - min) / Math.max(1, max - min)) * plotHeight;

  ctx.strokeStyle = "#d9e1e8";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#657586";
  ctx.font = "12px sans-serif";
  ctx.textAlign = "right";
  for (let tick = 0; tick <= 4; tick += 1) {
    const y = padding.top + (plotHeight * tick) / 4;
    const value = max - ((max - min) * tick) / 4;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(width - padding.right, y);
    ctx.stroke();
    ctx.fillText(formatNumber(value), padding.left - 8, y + 4);
  }

  if (options.type === "bar") {
    const barWidth = Math.max(5, plotWidth / data.length * 0.6);
    ctx.fillStyle = options.color || "#0f766e";
    data.forEach((item, index) => {
      const x = xFor(index) - barWidth / 2;
      const y = yFor(item.value);
      ctx.fillRect(x, y, barWidth, padding.top + plotHeight - y);
    });
  } else {
    ctx.strokeStyle = options.color || "#2563eb";
    ctx.lineWidth = 2;
    ctx.beginPath();
    data.forEach((item, index) => {
      const x = xFor(index);
      const y = yFor(item.value);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = options.color || "#2563eb";
    data.forEach((item, index) => {
      ctx.beginPath();
      ctx.arc(xFor(index), yFor(item.value), 3, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  ctx.fillStyle = "#657586";
  ctx.textAlign = "center";
  const labelStep = Math.max(1, Math.ceil(data.length / 6));
  data.forEach((item, index) => {
    if (index % labelStep === 0 || index === data.length - 1) {
      ctx.fillText(item.label, xFor(index), height - 16);
    }
  });
}

function renderMetrics() {
  setMetricNumber(elements.metrics.count, filteredRows.length);
  setMetricNumber(elements.metrics.medianUnit, median(filteredRows.map((row) => row.unit_price_yuan_m2)), " 元/㎡");
  setMetricNumber(elements.metrics.medianTotal, median(filteredRows.map((row) => row.total_price_wan)), " 万", 1);
  setMetricNumber(elements.metrics.anomalies, filteredRows.filter((row) => row.anomaly_flags).length);
}

function compareValues(a, b, key) {
  const av = a[key];
  const bv = b[key];
  if (Number.isFinite(av) && Number.isFinite(bv)) return av - bv;
  return String(av ?? "").localeCompare(String(bv ?? ""), "zh-CN");
}

function sortedRows() {
  const direction = sortState.direction === "asc" ? 1 : -1;
  return [...filteredRows].sort((a, b) => compareValues(a, b, sortState.key) * direction);
}

function renderTable() {
  const rows = sortedRows();
  elements.tableSummary.textContent = `${rows.length} 条记录`;
  elements.tableBody.innerHTML = "";
  if (!rows.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 11;
    cell.className = "empty";
    cell.textContent = "暂无符合条件的数据";
    row.appendChild(cell);
    elements.tableBody.appendChild(row);
    return;
  }
  rows.forEach((item) => {
    const row = document.createElement("tr");
    const cells = [
      item.community_name,
      item.district,
      item.business_area,
      item.transaction_date || "-",
      formatNumber(item.total_price_wan, 1),
      formatNumber(item.unit_price_yuan_m2),
      formatNumber(item.building_area_m2, 2),
      item.layout,
      item.floor,
      item.source_site,
      item.anomaly_flags
    ];
    cells.forEach((value, index) => {
      const cell = document.createElement("td");
      if (index === 9 && item.source_url) {
        const link = document.createElement("a");
        link.href = item.source_url;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = item.source_site || "来源";
        cell.appendChild(link);
      } else if (index === 10 && item.anomaly_flags) {
        const flag = document.createElement("span");
        flag.className = "flag";
        flag.textContent = item.anomaly_flags;
        cell.appendChild(flag);
      } else {
        cell.textContent = value ?? "";
      }
      row.appendChild(cell);
    });
    elements.tableBody.appendChild(row);
  });
}

function renderCharts() {
  drawChart("unitPriceChart", groupByMonth(filteredRows, "unit_price_yuan_m2", median), { color: "#2563eb" });
  drawChart("totalPriceChart", groupByMonth(filteredRows, "total_price_wan", median), { color: "#0f766e" });
  drawChart("volumeChart", groupCountByMonth(filteredRows), { color: "#15803d", type: "bar", zero: true });
  drawChart("compareChart", groupCommunityCompare(filteredRows), { color: "#c2410c", type: "bar", zero: true });
}

function render() {
  renderMetrics();
  renderCharts();
  renderTable();
}

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv() {
  const headers = [
    "小区名称", "所在城市", "行政区", "板块/商圈", "成交日期", "成交总价", "成交单价", "建筑面积",
    "户型", "楼层", "建成年代", "数据来源", "原始链接", "采集时间", "异常标记"
  ];
  const keys = [
    "community_name", "city", "district", "business_area", "transaction_date", "total_price_wan",
    "unit_price_yuan_m2", "building_area_m2", "layout", "floor", "build_year", "source_site",
    "source_url", "collected_at", "anomaly_flags"
  ];
  const lines = [headers.join(",")].concat(filteredRows.map((row) => keys.map((key) => csvEscape(row[key])).join(",")));
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "shenzhen_transactions_filtered.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

function bindEvents() {
  [elements.search, elements.startDate, elements.endDate, elements.area].forEach((input) => {
    input.addEventListener("input", applyFilters);
    input.addEventListener("change", applyFilters);
  });
  elements.period.addEventListener("change", () => {
    updatePeriodDates();
    applyFilters();
  });
  elements.district.addEventListener("change", () => {
    refreshFilterOptions();
    applyFilters();
  });
  elements.exportCsv.addEventListener("click", exportCsv);
  elements.csvInput.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const text = await file.text();
    allRows = parseCsv(text);
    refreshFilterOptions();
    applyFilters();
  });
  document.querySelectorAll("#transactionsTable th[data-sort]").forEach((header) => {
    header.addEventListener("click", () => {
      const key = header.dataset.sort;
      sortState = {
        key,
        direction: sortState.key === key && sortState.direction === "asc" ? "desc" : "asc"
      };
      renderTable();
    });
  });
  window.addEventListener("resize", renderCharts);
}

function init() {
  allRows = allRows.map(normalizeRow);
  updatePeriodDates();
  refreshFilterOptions();
  bindEvents();
  applyFilters();
}

init();
