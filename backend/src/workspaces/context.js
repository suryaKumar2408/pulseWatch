'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const workspaceContext = new AsyncLocalStorage();

function runWithWorkspace(workspaceId, callback) {
  return workspaceContext.run(workspaceId, callback);
}

function getCurrentWorkspaceId() {
  return workspaceContext.getStore();
}

module.exports = { runWithWorkspace, getCurrentWorkspaceId };
