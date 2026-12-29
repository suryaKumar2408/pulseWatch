'use strict';

const {
  QUEUE_NAME,
  SSL_JOB_NAME,
  DEFAULT_JOB_OPTIONS,
  getHealthCheckQueue,
  enqueueHealthCheck,
  enqueueSslCheck,
  closeHealthCheckQueue,
} = require('./healthCheckQueue');

const {
  DEFAULT_CONCURRENCY,
  DEAD_LETTER_QUEUE_NAME,
  processMonitorCheckJob,
  processSslCheckJob,
  createHealthCheckWorker,
} = require('./healthCheckWorker');

module.exports = {
  QUEUE_NAME,
  SSL_JOB_NAME,
  DEFAULT_JOB_OPTIONS,
  DEFAULT_CONCURRENCY,
  DEAD_LETTER_QUEUE_NAME,
  getHealthCheckQueue,
  enqueueHealthCheck,
  enqueueSslCheck,
  closeHealthCheckQueue,
  processMonitorCheckJob,
  processSslCheckJob,
  createHealthCheckWorker,
};
