// AIT-TBC | coreDb.mjs | Ramesh Konda | 2026-12-15 | Shared CORE (ARMNet) SQL connection for COREMailing: one pool, production guard
// Change log:
//   2026-12-15 RK AIT-TBC Initial version (moved out of core.mjs so data, templates and login share one pool)

// One connection pool to CORE for everything COREMailing does (recipient queries, templates, login, document save).
// Windows (integrated) auth by default, like the ARMNet CLR connections. Never enlisted in a caller's transaction.
import sql from 'mssql';

export const createCoreDb = (env) => {
  const server = env.CORE_DB_SERVER;
  const database = env.CORE_DB_NAME;
  let pool = null;

  const configured = () => !!(server && database);

  // Production-looking targets need BOTH APP_ENV=prod and CORE_ALLOW_PROD=true
  const guard = () => {
    if (!configured()) throw new Error('CORE_DB_SERVER and CORE_DB_NAME are not set.');
    if (/prod/i.test(`${server} ${database}`) && !(env.APP_ENV === 'prod' && env.CORE_ALLOW_PROD === 'true')) {
      throw new Error(`${server}/${database} looks like production. Only allowed with APP_ENV=prod and CORE_ALLOW_PROD=true.`);
    }
  };

  const connect = async () => {
    if (pool) return pool;
    guard();
    const trustCert = env.CORE_DB_TRUST_CERT === 'true';
    if ((env.CORE_DB_AUTH || 'windows') === 'windows') {
      // Integrated security; needs ODBC Driver 17/18 on Windows
      const { default: winSql } = await import('mssql/msnodesqlv8.js');
      const driver = env.CORE_DB_ODBC_DRIVER || 'ODBC Driver 17 for SQL Server';
      pool = await new winSql.ConnectionPool({
        driver: 'msnodesqlv8',
        connectionString: `Driver={${driver}};Server=${server};Database=${database};Trusted_Connection=yes;${trustCert ? 'TrustServerCertificate=yes;' : ''}`,
        pool: { max: 4 },
        requestTimeout: 60000,
      }).connect();
      pool.__lib = winSql;
    } else {
      pool = await new sql.ConnectionPool({
        server,
        database,
        user: env.CORE_DB_USER,
        password: env.CORE_DB_PASSWORD,
        options: { encrypt: env.CORE_DB_ENCRYPT !== 'false', trustServerCertificate: trustCert },
        pool: { max: 4 },
        requestTimeout: 60000,
      }).connect();
      pool.__lib = sql;
    }
    return pool;
  };

  // request() returns { req, T }: a fresh request on the shared pool and the mssql type namespace
  const request = async () => {
    const p = await connect();
    return { req: p.request(), T: p.__lib };
  };

  return { server, database, configured, guard, connect, request };
};
