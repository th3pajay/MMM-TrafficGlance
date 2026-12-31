"use strict";

const DAY_MS = 86400000;

function startOfUtcMonth(date) {
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function startOfNextUtcMonth(date) {
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

function computePacedIntervalMs({
    quota,
    callsThisMonth,
    routesCount,
    now = Date.now(),
    configuredIntervalMs,
    minIntervalMs = 60000,
    maxIntervalMs = DAY_MS
}) {
    const remainingQuota = Math.max(0, quota - callsThisMonth);
    const daysRemaining = Math.max((startOfNextUtcMonth(new Date(now)) - now) / DAY_MS, 1 / 24);
    const callsPerDayBudget = remainingQuota / daysRemaining;
    const cycleIntervalMs = callsPerDayBudget > 0
        ? (DAY_MS * routesCount) / callsPerDayBudget
        : maxIntervalMs;
    return Math.min(maxIntervalMs, Math.max(configuredIntervalMs, minIntervalMs, cycleIntervalMs));
}

function nextUtcMidnight(now) {
    return (Math.floor(now / DAY_MS) + 1) * DAY_MS;
}

module.exports = { computePacedIntervalMs, startOfUtcMonth, startOfNextUtcMonth, nextUtcMidnight, DAY_MS };
