'use strict';

const path = require('node:path');

jest.mock('dotenv', () => ({ config: jest.fn() }));

const dotenv = require('dotenv');

describe('backend environment loading', () => {
  it('loads the repository-root env file for package scripts run from backend', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      jest.isolateModules(() => {
        require('../src/config');
      });
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
    }

    expect(dotenv.config).toHaveBeenCalledWith({
      path: path.resolve(__dirname, '../../.env'),
    });
  });

  it('does not load dotenv files in test mode', () => {
    jest.isolateModules(() => {
      require('../src/config');
    });

    expect(dotenv.config).not.toHaveBeenCalled();
  });
});
