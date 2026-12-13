'use strict';

const config = require('./index');

const safetyLimits = Object.freeze({
  get clientsPerWorkspace() {
    return config.MAX_CLIENTS_PER_WORKSPACE;
  },
  get monitorsPerWorkspace() {
    return config.MAX_MONITORS_PER_WORKSPACE;
  },
  get minimumMonitorIntervalSeconds() {
    return config.MIN_MONITOR_INTERVAL_SECONDS;
  },
  get membersPerWorkspace() {
    return config.MAX_MEMBERS_PER_WORKSPACE;
  },
  get requestsPerWorkspace() {
    return config.WORKSPACE_REQUEST_LIMIT;
  },
  get workspaceRequestWindowMs() {
    return config.WORKSPACE_REQUEST_WINDOW_MS;
  },
});

module.exports = safetyLimits;
