var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// harness_workspace.ts
var import_path12 = __toESM(require("path"));
var import_fs5 = require("fs");
var import_electron11 = require("electron");

// cooling-platform/src/main/db/index.ts
var import_promises3 = require("fs/promises");
var import_path4 = __toESM(require("path"));
var import_better_sqlite3 = __toESM(require("better-sqlite3"));

// cooling-platform/src/main/db/migrate.ts
var import_promises2 = require("fs/promises");
var import_path3 = __toESM(require("path"));
var import_electron2 = require("electron");

// cooling-platform/src/main/utils/logger.ts
var import_promises = require("fs/promises");
var import_path2 = __toESM(require("path"));

// cooling-platform/src/main/utils/paths.ts
var import_electron = require("electron");
var import_path = __toESM(require("path"));
function getAppDataRoot() {
  return import_electron.app.getPath("userData");
}
function getDataDir() {
  return import_path.default.join(getAppDataRoot(), "data");
}
function getDbPath() {
  return import_path.default.join(getDataDir(), "app.db");
}
function getBackupDir() {
  return import_path.default.join(getAppDataRoot(), "backups");
}
function getLogDir() {
  return import_path.default.join(getAppDataRoot(), "logs");
}

// cooling-platform/src/main/utils/result.ts
var AppError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "AppError";
  }
};
function ok(data) {
  return { ok: true, data };
}
function fail(error) {
  return { ok: false, error };
}
function toErrorMessage(error, fallback = "\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u67E5\u770B\u65E5\u5FD7") {
  if (error instanceof AppError) return error.message;
  return fallback;
}
function describeError(error) {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

// cooling-platform/src/main/utils/logger.ts
function fileNameOf(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `app-${year}-${month}-${day}.log`;
}
function formatLine(level, message, detail) {
  const time = (/* @__PURE__ */ new Date()).toISOString();
  const extra = detail === void 0 ? "" : ` | ${describeError(detail)}`;
  return `[${time}] [${level}] ${message}${extra}
`;
}
function write(level, message, detail) {
  const dir = getLogDir();
  const file = import_path2.default.join(dir, fileNameOf(/* @__PURE__ */ new Date()));
  const content = formatLine(level, message, detail);
  void (0, import_promises.mkdir)(dir, { recursive: true }).then(() => (0, import_promises.appendFile)(file, content, "utf8")).catch(() => void 0);
}
var logger = {
  info(message, detail) {
    write("INFO", message, detail);
  },
  warn(message, detail) {
    write("WARN", message, detail);
  },
  error(message, detail) {
    write("ERROR", message, detail);
  }
};

// cooling-platform/src/main/db/migrate.ts
var MIGRATION_FILE_PATTERN = /^(\d+)_[A-Za-z0-9_-]+\.sql$/;
var SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`;
async function resolveMigrationsDir() {
  const appPath = import_electron2.app.getAppPath();
  const candidates = [
    import_path3.default.join(appPath, "src", "main", "db", "migrations"),
    import_path3.default.join(appPath, "out", "main", "migrations"),
    import_path3.default.join(__dirname, "migrations"),
    import_path3.default.join(__dirname, "db", "migrations")
  ];
  for (const candidate of candidates) {
    try {
      const entries = await (0, import_promises2.readdir)(candidate);
      if (entries.length > 0) return candidate;
    } catch {
      continue;
    }
  }
  throw new AppError("\u627E\u4E0D\u5230\u6570\u636E\u5E93\u8FC1\u79FB\u76EE\u5F55\uFF0C\u53EF\u80FD\u662F\u5B89\u88C5\u5305\u4E0D\u5B8C\u6574");
}
async function listMigrationFiles() {
  const dir = await resolveMigrationsDir();
  const entries = await (0, import_promises2.readdir)(dir);
  const files = [];
  for (const entry of entries) {
    const matched = MIGRATION_FILE_PATTERN.exec(entry);
    if (!matched) continue;
    const versionText = matched[1];
    if (!versionText) continue;
    const version = Number.parseInt(versionText, 10);
    if (!Number.isInteger(version)) continue;
    files.push({ version, name: entry, filePath: import_path3.default.join(dir, entry) });
  }
  files.sort((left, right) => left.version - right.version);
  return files;
}
function readAppliedVersions(db) {
  const rows = db.prepare("SELECT version FROM schema_migrations").all();
  return new Set(rows.map((row) => row.version));
}
async function runMigrations(db) {
  db.exec(SCHEMA_MIGRATIONS_SQL);
  const applied = readAppliedVersions(db);
  const files = await listMigrationFiles();
  if (files.length === 0) {
    logger.warn("\u8FC1\u79FB\u76EE\u5F55\u91CC\u6CA1\u6709\u4EFB\u4F55 .sql \u6587\u4EF6");
    return;
  }
  for (const file of files) {
    if (applied.has(file.version)) continue;
    const sql = await (0, import_promises2.readFile)(file.filePath, "utf8");
    const apply = db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        file.version,
        file.name,
        (/* @__PURE__ */ new Date()).toISOString()
      );
    });
    apply();
    logger.info(`\u6570\u636E\u5E93\u8FC1\u79FB\u5DF2\u6267\u884C\uFF1A${file.name}`);
  }
}

// cooling-platform/src/main/db/index.ts
var instance = null;
async function initDb() {
  if (instance) return instance;
  const file = getDbPath();
  await (0, import_promises3.mkdir)(import_path4.default.dirname(file), { recursive: true });
  const db = new import_better_sqlite3.default(file);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  await runMigrations(db);
  instance = db;
  logger.info(`\u6570\u636E\u5E93\u5DF2\u5C31\u7EEA\uFF1A${file}`);
  return db;
}
function getDb() {
  if (!instance) throw new AppError("\u6570\u636E\u5E93\u5C1A\u672A\u521D\u59CB\u5316");
  return instance;
}
function closeDb() {
  if (!instance) return;
  instance.close();
  instance = null;
}

// cooling-platform/src/main/ipc/registerIpc.ts
var import_electron10 = require("electron");

// cooling-platform/src/main/ipc/appIpc.ts
var import_promises7 = require("fs/promises");
var import_path8 = __toESM(require("path"));
var import_electron4 = require("electron");

// cooling-platform/node_modules/zod/v3/external.js
var external_exports = {};
__export(external_exports, {
  BRAND: () => BRAND,
  DIRTY: () => DIRTY,
  EMPTY_PATH: () => EMPTY_PATH,
  INVALID: () => INVALID,
  NEVER: () => NEVER,
  OK: () => OK,
  ParseStatus: () => ParseStatus,
  Schema: () => ZodType,
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBigInt: () => ZodBigInt,
  ZodBoolean: () => ZodBoolean,
  ZodBranded: () => ZodBranded,
  ZodCatch: () => ZodCatch,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodEffects: () => ZodEffects,
  ZodEnum: () => ZodEnum,
  ZodError: () => ZodError,
  ZodFirstPartyTypeKind: () => ZodFirstPartyTypeKind,
  ZodFunction: () => ZodFunction,
  ZodIntersection: () => ZodIntersection,
  ZodIssueCode: () => ZodIssueCode,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNativeEnum: () => ZodNativeEnum,
  ZodNever: () => ZodNever,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodParsedType: () => ZodParsedType,
  ZodPipeline: () => ZodPipeline,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRecord: () => ZodRecord,
  ZodSchema: () => ZodType,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodSymbol: () => ZodSymbol,
  ZodTransformer: () => ZodEffects,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  addIssueToContext: () => addIssueToContext,
  any: () => anyType,
  array: () => arrayType,
  bigint: () => bigIntType,
  boolean: () => booleanType,
  coerce: () => coerce,
  custom: () => custom,
  date: () => dateType,
  datetimeRegex: () => datetimeRegex,
  defaultErrorMap: () => en_default,
  discriminatedUnion: () => discriminatedUnionType,
  effect: () => effectsType,
  enum: () => enumType,
  function: () => functionType,
  getErrorMap: () => getErrorMap,
  getParsedType: () => getParsedType,
  instanceof: () => instanceOfType,
  intersection: () => intersectionType,
  isAborted: () => isAborted,
  isAsync: () => isAsync,
  isDirty: () => isDirty,
  isValid: () => isValid,
  late: () => late,
  lazy: () => lazyType,
  literal: () => literalType,
  makeIssue: () => makeIssue,
  map: () => mapType,
  nan: () => nanType,
  nativeEnum: () => nativeEnumType,
  never: () => neverType,
  null: () => nullType,
  nullable: () => nullableType,
  number: () => numberType,
  object: () => objectType,
  objectUtil: () => objectUtil,
  oboolean: () => oboolean,
  onumber: () => onumber,
  optional: () => optionalType,
  ostring: () => ostring,
  pipeline: () => pipelineType,
  preprocess: () => preprocessType,
  promise: () => promiseType,
  quotelessJson: () => quotelessJson,
  record: () => recordType,
  set: () => setType,
  setErrorMap: () => setErrorMap,
  strictObject: () => strictObjectType,
  string: () => stringType,
  symbol: () => symbolType,
  transformer: () => effectsType,
  tuple: () => tupleType,
  undefined: () => undefinedType,
  union: () => unionType,
  unknown: () => unknownType,
  util: () => util,
  void: () => voidType
});

// cooling-platform/node_modules/zod/v3/helpers/util.js
var util;
(function(util2) {
  util2.assertEqual = (_) => {
  };
  function assertIs(_arg) {
  }
  util2.assertIs = assertIs;
  function assertNever(_x) {
    throw new Error();
  }
  util2.assertNever = assertNever;
  util2.arrayToEnum = (items) => {
    const obj = {};
    for (const item of items) {
      obj[item] = item;
    }
    return obj;
  };
  util2.getValidEnumValues = (obj) => {
    const validKeys = util2.objectKeys(obj).filter((k) => typeof obj[obj[k]] !== "number");
    const filtered = {};
    for (const k of validKeys) {
      filtered[k] = obj[k];
    }
    return util2.objectValues(filtered);
  };
  util2.objectValues = (obj) => {
    return util2.objectKeys(obj).map(function(e) {
      return obj[e];
    });
  };
  util2.objectKeys = typeof Object.keys === "function" ? (obj) => Object.keys(obj) : (object) => {
    const keys = [];
    for (const key in object) {
      if (Object.prototype.hasOwnProperty.call(object, key)) {
        keys.push(key);
      }
    }
    return keys;
  };
  util2.find = (arr, checker) => {
    for (const item of arr) {
      if (checker(item))
        return item;
    }
    return void 0;
  };
  util2.isInteger = typeof Number.isInteger === "function" ? (val) => Number.isInteger(val) : (val) => typeof val === "number" && Number.isFinite(val) && Math.floor(val) === val;
  function joinValues(array, separator = " | ") {
    return array.map((val) => typeof val === "string" ? `'${val}'` : val).join(separator);
  }
  util2.joinValues = joinValues;
  util2.jsonStringifyReplacer = (_, value) => {
    if (typeof value === "bigint") {
      return value.toString();
    }
    return value;
  };
})(util || (util = {}));
var objectUtil;
(function(objectUtil2) {
  objectUtil2.mergeShapes = (first, second) => {
    return {
      ...first,
      ...second
      // second overwrites first
    };
  };
})(objectUtil || (objectUtil = {}));
var ZodParsedType = util.arrayToEnum([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set"
]);
var getParsedType = (data) => {
  const t = typeof data;
  switch (t) {
    case "undefined":
      return ZodParsedType.undefined;
    case "string":
      return ZodParsedType.string;
    case "number":
      return Number.isNaN(data) ? ZodParsedType.nan : ZodParsedType.number;
    case "boolean":
      return ZodParsedType.boolean;
    case "function":
      return ZodParsedType.function;
    case "bigint":
      return ZodParsedType.bigint;
    case "symbol":
      return ZodParsedType.symbol;
    case "object":
      if (Array.isArray(data)) {
        return ZodParsedType.array;
      }
      if (data === null) {
        return ZodParsedType.null;
      }
      if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
        return ZodParsedType.promise;
      }
      if (typeof Map !== "undefined" && data instanceof Map) {
        return ZodParsedType.map;
      }
      if (typeof Set !== "undefined" && data instanceof Set) {
        return ZodParsedType.set;
      }
      if (typeof Date !== "undefined" && data instanceof Date) {
        return ZodParsedType.date;
      }
      return ZodParsedType.object;
    default:
      return ZodParsedType.unknown;
  }
};

// cooling-platform/node_modules/zod/v3/ZodError.js
var ZodIssueCode = util.arrayToEnum([
  "invalid_type",
  "invalid_literal",
  "custom",
  "invalid_union",
  "invalid_union_discriminator",
  "invalid_enum_value",
  "unrecognized_keys",
  "invalid_arguments",
  "invalid_return_type",
  "invalid_date",
  "invalid_string",
  "too_small",
  "too_big",
  "invalid_intersection_types",
  "not_multiple_of",
  "not_finite"
]);
var quotelessJson = (obj) => {
  const json = JSON.stringify(obj, null, 2);
  return json.replace(/"([^"]+)":/g, "$1:");
};
var ZodError = class _ZodError extends Error {
  get errors() {
    return this.issues;
  }
  constructor(issues) {
    super();
    this.issues = [];
    this.addIssue = (sub) => {
      this.issues = [...this.issues, sub];
    };
    this.addIssues = (subs = []) => {
      this.issues = [...this.issues, ...subs];
    };
    const actualProto = new.target.prototype;
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(this, actualProto);
    } else {
      this.__proto__ = actualProto;
    }
    this.name = "ZodError";
    this.issues = issues;
  }
  format(_mapper) {
    const mapper = _mapper || function(issue) {
      return issue.message;
    };
    const fieldErrors = { _errors: [] };
    const processError = (error) => {
      for (const issue of error.issues) {
        if (issue.code === "invalid_union") {
          issue.unionErrors.map(processError);
        } else if (issue.code === "invalid_return_type") {
          processError(issue.returnTypeError);
        } else if (issue.code === "invalid_arguments") {
          processError(issue.argumentsError);
        } else if (issue.path.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < issue.path.length) {
            const el = issue.path[i];
            const terminal = i === issue.path.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    };
    processError(this);
    return fieldErrors;
  }
  static assert(value) {
    if (!(value instanceof _ZodError)) {
      throw new Error(`Not a ZodError: ${value}`);
    }
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, util.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(mapper = (issue) => issue.message) {
    const fieldErrors = {};
    const formErrors = [];
    for (const sub of this.issues) {
      if (sub.path.length > 0) {
        const firstEl = sub.path[0];
        fieldErrors[firstEl] = fieldErrors[firstEl] || [];
        fieldErrors[firstEl].push(mapper(sub));
      } else {
        formErrors.push(mapper(sub));
      }
    }
    return { formErrors, fieldErrors };
  }
  get formErrors() {
    return this.flatten();
  }
};
ZodError.create = (issues) => {
  const error = new ZodError(issues);
  return error;
};

// cooling-platform/node_modules/zod/v3/locales/en.js
var errorMap = (issue, _ctx) => {
  let message;
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === ZodParsedType.undefined) {
        message = "Required";
      } else {
        message = `Expected ${issue.expected}, received ${issue.received}`;
      }
      break;
    case ZodIssueCode.invalid_literal:
      message = `Invalid literal value, expected ${JSON.stringify(issue.expected, util.jsonStringifyReplacer)}`;
      break;
    case ZodIssueCode.unrecognized_keys:
      message = `Unrecognized key(s) in object: ${util.joinValues(issue.keys, ", ")}`;
      break;
    case ZodIssueCode.invalid_union:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_union_discriminator:
      message = `Invalid discriminator value. Expected ${util.joinValues(issue.options)}`;
      break;
    case ZodIssueCode.invalid_enum_value:
      message = `Invalid enum value. Expected ${util.joinValues(issue.options)}, received '${issue.received}'`;
      break;
    case ZodIssueCode.invalid_arguments:
      message = `Invalid function arguments`;
      break;
    case ZodIssueCode.invalid_return_type:
      message = `Invalid function return type`;
      break;
    case ZodIssueCode.invalid_date:
      message = `Invalid date`;
      break;
    case ZodIssueCode.invalid_string:
      if (typeof issue.validation === "object") {
        if ("includes" in issue.validation) {
          message = `Invalid input: must include "${issue.validation.includes}"`;
          if (typeof issue.validation.position === "number") {
            message = `${message} at one or more positions greater than or equal to ${issue.validation.position}`;
          }
        } else if ("startsWith" in issue.validation) {
          message = `Invalid input: must start with "${issue.validation.startsWith}"`;
        } else if ("endsWith" in issue.validation) {
          message = `Invalid input: must end with "${issue.validation.endsWith}"`;
        } else {
          util.assertNever(issue.validation);
        }
      } else if (issue.validation !== "regex") {
        message = `Invalid ${issue.validation}`;
      } else {
        message = "Invalid";
      }
      break;
    case ZodIssueCode.too_small:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `more than`} ${issue.minimum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `over`} ${issue.minimum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "bigint")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${new Date(Number(issue.minimum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.too_big:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `less than`} ${issue.maximum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `under`} ${issue.maximum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "bigint")
        message = `BigInt must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly` : issue.inclusive ? `smaller than or equal to` : `smaller than`} ${new Date(Number(issue.maximum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.custom:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_intersection_types:
      message = `Intersection results could not be merged`;
      break;
    case ZodIssueCode.not_multiple_of:
      message = `Number must be a multiple of ${issue.multipleOf}`;
      break;
    case ZodIssueCode.not_finite:
      message = "Number must be finite";
      break;
    default:
      message = _ctx.defaultError;
      util.assertNever(issue);
  }
  return { message };
};
var en_default = errorMap;

// cooling-platform/node_modules/zod/v3/errors.js
var overrideErrorMap = en_default;
function setErrorMap(map) {
  overrideErrorMap = map;
}
function getErrorMap() {
  return overrideErrorMap;
}

// cooling-platform/node_modules/zod/v3/helpers/parseUtil.js
var makeIssue = (params) => {
  const { data, path: path13, errorMaps, issueData } = params;
  const fullPath = [...path13, ...issueData.path || []];
  const fullIssue = {
    ...issueData,
    path: fullPath
  };
  if (issueData.message !== void 0) {
    return {
      ...issueData,
      path: fullPath,
      message: issueData.message
    };
  }
  let errorMessage = "";
  const maps = errorMaps.filter((m) => !!m).slice().reverse();
  for (const map of maps) {
    errorMessage = map(fullIssue, { data, defaultError: errorMessage }).message;
  }
  return {
    ...issueData,
    path: fullPath,
    message: errorMessage
  };
};
var EMPTY_PATH = [];
function addIssueToContext(ctx, issueData) {
  const overrideMap = getErrorMap();
  const issue = makeIssue({
    issueData,
    data: ctx.data,
    path: ctx.path,
    errorMaps: [
      ctx.common.contextualErrorMap,
      // contextual error map is first priority
      ctx.schemaErrorMap,
      // then schema-bound map if available
      overrideMap,
      // then global override map
      overrideMap === en_default ? void 0 : en_default
      // then global default map
    ].filter((x) => !!x)
  });
  ctx.common.issues.push(issue);
}
var ParseStatus = class _ParseStatus {
  constructor() {
    this.value = "valid";
  }
  dirty() {
    if (this.value === "valid")
      this.value = "dirty";
  }
  abort() {
    if (this.value !== "aborted")
      this.value = "aborted";
  }
  static mergeArray(status, results) {
    const arrayValue = [];
    for (const s of results) {
      if (s.status === "aborted")
        return INVALID;
      if (s.status === "dirty")
        status.dirty();
      arrayValue.push(s.value);
    }
    return { status: status.value, value: arrayValue };
  }
  static async mergeObjectAsync(status, pairs) {
    const syncPairs = [];
    for (const pair of pairs) {
      const key = await pair.key;
      const value = await pair.value;
      syncPairs.push({
        key,
        value
      });
    }
    return _ParseStatus.mergeObjectSync(status, syncPairs);
  }
  static mergeObjectSync(status, pairs) {
    const finalObject = {};
    for (const pair of pairs) {
      const { key, value } = pair;
      if (key.status === "aborted")
        return INVALID;
      if (value.status === "aborted")
        return INVALID;
      if (key.status === "dirty")
        status.dirty();
      if (value.status === "dirty")
        status.dirty();
      if (key.value !== "__proto__" && (typeof value.value !== "undefined" || pair.alwaysSet)) {
        finalObject[key.value] = value.value;
      }
    }
    return { status: status.value, value: finalObject };
  }
};
var INVALID = Object.freeze({
  status: "aborted"
});
var DIRTY = (value) => ({ status: "dirty", value });
var OK = (value) => ({ status: "valid", value });
var isAborted = (x) => x.status === "aborted";
var isDirty = (x) => x.status === "dirty";
var isValid = (x) => x.status === "valid";
var isAsync = (x) => typeof Promise !== "undefined" && x instanceof Promise;

// cooling-platform/node_modules/zod/v3/helpers/errorUtil.js
var errorUtil;
(function(errorUtil2) {
  errorUtil2.errToObj = (message) => typeof message === "string" ? { message } : message || {};
  errorUtil2.toString = (message) => typeof message === "string" ? message : message?.message;
})(errorUtil || (errorUtil = {}));

// cooling-platform/node_modules/zod/v3/types.js
var ParseInputLazyPath = class {
  constructor(parent, value, path13, key) {
    this._cachedPath = [];
    this.parent = parent;
    this.data = value;
    this._path = path13;
    this._key = key;
  }
  get path() {
    if (!this._cachedPath.length) {
      if (Array.isArray(this._key)) {
        this._cachedPath.push(...this._path, ...this._key);
      } else {
        this._cachedPath.push(...this._path, this._key);
      }
    }
    return this._cachedPath;
  }
};
var handleResult = (ctx, result) => {
  if (isValid(result)) {
    return { success: true, data: result.value };
  } else {
    if (!ctx.common.issues.length) {
      throw new Error("Validation failed but no issues detected.");
    }
    return {
      success: false,
      get error() {
        if (this._error)
          return this._error;
        const error = new ZodError(ctx.common.issues);
        this._error = error;
        return this._error;
      }
    };
  }
};
function processCreateParams(params) {
  if (!params)
    return {};
  const { errorMap: errorMap2, invalid_type_error, required_error, description } = params;
  if (errorMap2 && (invalid_type_error || required_error)) {
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  }
  if (errorMap2)
    return { errorMap: errorMap2, description };
  const customMap = (iss, ctx) => {
    const { message } = params;
    if (iss.code === "invalid_enum_value") {
      return { message: message ?? ctx.defaultError };
    }
    if (typeof ctx.data === "undefined") {
      return { message: message ?? required_error ?? ctx.defaultError };
    }
    if (iss.code !== "invalid_type")
      return { message: ctx.defaultError };
    return { message: message ?? invalid_type_error ?? ctx.defaultError };
  };
  return { errorMap: customMap, description };
}
var ZodType = class {
  get description() {
    return this._def.description;
  }
  _getType(input) {
    return getParsedType(input.data);
  }
  _getOrReturnCtx(input, ctx) {
    return ctx || {
      common: input.parent.common,
      data: input.data,
      parsedType: getParsedType(input.data),
      schemaErrorMap: this._def.errorMap,
      path: input.path,
      parent: input.parent
    };
  }
  _processInputParams(input) {
    return {
      status: new ParseStatus(),
      ctx: {
        common: input.parent.common,
        data: input.data,
        parsedType: getParsedType(input.data),
        schemaErrorMap: this._def.errorMap,
        path: input.path,
        parent: input.parent
      }
    };
  }
  _parseSync(input) {
    const result = this._parse(input);
    if (isAsync(result)) {
      throw new Error("Synchronous parse encountered promise.");
    }
    return result;
  }
  _parseAsync(input) {
    const result = this._parse(input);
    return Promise.resolve(result);
  }
  parse(data, params) {
    const result = this.safeParse(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  safeParse(data, params) {
    const ctx = {
      common: {
        issues: [],
        async: params?.async ?? false,
        contextualErrorMap: params?.errorMap
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const result = this._parseSync({ data, path: ctx.path, parent: ctx });
    return handleResult(ctx, result);
  }
  "~validate"(data) {
    const ctx = {
      common: {
        issues: [],
        async: !!this["~standard"].async
      },
      path: [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    if (!this["~standard"].async) {
      try {
        const result = this._parseSync({ data, path: [], parent: ctx });
        return isValid(result) ? {
          value: result.value
        } : {
          issues: ctx.common.issues
        };
      } catch (err) {
        if (err?.message?.toLowerCase()?.includes("encountered")) {
          this["~standard"].async = true;
        }
        ctx.common = {
          issues: [],
          async: true
        };
      }
    }
    return this._parseAsync({ data, path: [], parent: ctx }).then((result) => isValid(result) ? {
      value: result.value
    } : {
      issues: ctx.common.issues
    });
  }
  async parseAsync(data, params) {
    const result = await this.safeParseAsync(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  async safeParseAsync(data, params) {
    const ctx = {
      common: {
        issues: [],
        contextualErrorMap: params?.errorMap,
        async: true
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const maybeAsyncResult = this._parse({ data, path: ctx.path, parent: ctx });
    const result = await (isAsync(maybeAsyncResult) ? maybeAsyncResult : Promise.resolve(maybeAsyncResult));
    return handleResult(ctx, result);
  }
  refine(check, message) {
    const getIssueProperties = (val) => {
      if (typeof message === "string" || typeof message === "undefined") {
        return { message };
      } else if (typeof message === "function") {
        return message(val);
      } else {
        return message;
      }
    };
    return this._refinement((val, ctx) => {
      const result = check(val);
      const setError = () => ctx.addIssue({
        code: ZodIssueCode.custom,
        ...getIssueProperties(val)
      });
      if (typeof Promise !== "undefined" && result instanceof Promise) {
        return result.then((data) => {
          if (!data) {
            setError();
            return false;
          } else {
            return true;
          }
        });
      }
      if (!result) {
        setError();
        return false;
      } else {
        return true;
      }
    });
  }
  refinement(check, refinementData) {
    return this._refinement((val, ctx) => {
      if (!check(val)) {
        ctx.addIssue(typeof refinementData === "function" ? refinementData(val, ctx) : refinementData);
        return false;
      } else {
        return true;
      }
    });
  }
  _refinement(refinement) {
    return new ZodEffects({
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "refinement", refinement }
    });
  }
  superRefine(refinement) {
    return this._refinement(refinement);
  }
  constructor(def) {
    this.spa = this.safeParseAsync;
    this._def = def;
    this.parse = this.parse.bind(this);
    this.safeParse = this.safeParse.bind(this);
    this.parseAsync = this.parseAsync.bind(this);
    this.safeParseAsync = this.safeParseAsync.bind(this);
    this.spa = this.spa.bind(this);
    this.refine = this.refine.bind(this);
    this.refinement = this.refinement.bind(this);
    this.superRefine = this.superRefine.bind(this);
    this.optional = this.optional.bind(this);
    this.nullable = this.nullable.bind(this);
    this.nullish = this.nullish.bind(this);
    this.array = this.array.bind(this);
    this.promise = this.promise.bind(this);
    this.or = this.or.bind(this);
    this.and = this.and.bind(this);
    this.transform = this.transform.bind(this);
    this.brand = this.brand.bind(this);
    this.default = this.default.bind(this);
    this.catch = this.catch.bind(this);
    this.describe = this.describe.bind(this);
    this.pipe = this.pipe.bind(this);
    this.readonly = this.readonly.bind(this);
    this.isNullable = this.isNullable.bind(this);
    this.isOptional = this.isOptional.bind(this);
    this["~standard"] = {
      version: 1,
      vendor: "zod",
      validate: (data) => this["~validate"](data)
    };
  }
  optional() {
    return ZodOptional.create(this, this._def);
  }
  nullable() {
    return ZodNullable.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ZodArray.create(this);
  }
  promise() {
    return ZodPromise.create(this, this._def);
  }
  or(option) {
    return ZodUnion.create([this, option], this._def);
  }
  and(incoming) {
    return ZodIntersection.create(this, incoming, this._def);
  }
  transform(transform) {
    return new ZodEffects({
      ...processCreateParams(this._def),
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "transform", transform }
    });
  }
  default(def) {
    const defaultValueFunc = typeof def === "function" ? def : () => def;
    return new ZodDefault({
      ...processCreateParams(this._def),
      innerType: this,
      defaultValue: defaultValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodDefault
    });
  }
  brand() {
    return new ZodBranded({
      typeName: ZodFirstPartyTypeKind.ZodBranded,
      type: this,
      ...processCreateParams(this._def)
    });
  }
  catch(def) {
    const catchValueFunc = typeof def === "function" ? def : () => def;
    return new ZodCatch({
      ...processCreateParams(this._def),
      innerType: this,
      catchValue: catchValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodCatch
    });
  }
  describe(description) {
    const This = this.constructor;
    return new This({
      ...this._def,
      description
    });
  }
  pipe(target) {
    return ZodPipeline.create(this, target);
  }
  readonly() {
    return ZodReadonly.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
};
var cuidRegex = /^c[^\s-]{8,}$/i;
var cuid2Regex = /^[0-9a-z]+$/;
var ulidRegex = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
var uuidRegex = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i;
var nanoidRegex = /^[a-z0-9_-]{21}$/i;
var jwtRegex = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/;
var durationRegex = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
var emailRegex = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i;
var _emojiRegex = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
var emojiRegex;
var ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv4CidrRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/;
var ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;
var ipv6CidrRegex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64Regex = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/;
var base64urlRegex = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/;
var dateRegexSource = `((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))`;
var dateRegex = new RegExp(`^${dateRegexSource}$`);
function timeRegexSource(args) {
  let secondsRegexSource = `[0-5]\\d`;
  if (args.precision) {
    secondsRegexSource = `${secondsRegexSource}\\.\\d{${args.precision}}`;
  } else if (args.precision == null) {
    secondsRegexSource = `${secondsRegexSource}(\\.\\d+)?`;
  }
  const secondsQuantifier = args.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${secondsRegexSource})${secondsQuantifier}`;
}
function timeRegex(args) {
  return new RegExp(`^${timeRegexSource(args)}$`);
}
function datetimeRegex(args) {
  let regex = `${dateRegexSource}T${timeRegexSource(args)}`;
  const opts = [];
  opts.push(args.local ? `Z?` : `Z`);
  if (args.offset)
    opts.push(`([+-]\\d{2}:?\\d{2})`);
  regex = `${regex}(${opts.join("|")})`;
  return new RegExp(`^${regex}$`);
}
function isValidIP(ip, version) {
  if ((version === "v4" || !version) && ipv4Regex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6Regex.test(ip)) {
    return true;
  }
  return false;
}
function isValidJWT(jwt, alg) {
  if (!jwtRegex.test(jwt))
    return false;
  try {
    const [header] = jwt.split(".");
    if (!header)
      return false;
    const base64 = header.replace(/-/g, "+").replace(/_/g, "/").padEnd(header.length + (4 - header.length % 4) % 4, "=");
    const decoded = JSON.parse(atob(base64));
    if (typeof decoded !== "object" || decoded === null)
      return false;
    if ("typ" in decoded && decoded?.typ !== "JWT")
      return false;
    if (!decoded.alg)
      return false;
    if (alg && decoded.alg !== alg)
      return false;
    return true;
  } catch {
    return false;
  }
}
function isValidCidr(ip, version) {
  if ((version === "v4" || !version) && ipv4CidrRegex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6CidrRegex.test(ip)) {
    return true;
  }
  return false;
}
var ZodString = class _ZodString extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = String(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.string) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.string,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.length < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.length > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "length") {
        const tooBig = input.data.length > check.value;
        const tooSmall = input.data.length < check.value;
        if (tooBig || tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          if (tooBig) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_big,
              maximum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          } else if (tooSmall) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_small,
              minimum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          }
          status.dirty();
        }
      } else if (check.kind === "email") {
        if (!emailRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "email",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "emoji") {
        if (!emojiRegex) {
          emojiRegex = new RegExp(_emojiRegex, "u");
        }
        if (!emojiRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "emoji",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "uuid") {
        if (!uuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "uuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "nanoid") {
        if (!nanoidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "nanoid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid") {
        if (!cuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cuid2") {
        if (!cuid2Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid2",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ulid") {
        if (!ulidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ulid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "url") {
        try {
          new URL(input.data);
        } catch {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "regex") {
        check.regex.lastIndex = 0;
        const testResult = check.regex.test(input.data);
        if (!testResult) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "regex",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "trim") {
        input.data = input.data.trim();
      } else if (check.kind === "includes") {
        if (!input.data.includes(check.value, check.position)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { includes: check.value, position: check.position },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "toLowerCase") {
        input.data = input.data.toLowerCase();
      } else if (check.kind === "toUpperCase") {
        input.data = input.data.toUpperCase();
      } else if (check.kind === "startsWith") {
        if (!input.data.startsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { startsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "endsWith") {
        if (!input.data.endsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { endsWith: check.value },
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "datetime") {
        const regex = datetimeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "datetime",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "date") {
        const regex = dateRegex;
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "date",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "time") {
        const regex = timeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "time",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "duration") {
        if (!durationRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "duration",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "ip") {
        if (!isValidIP(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ip",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "jwt") {
        if (!isValidJWT(input.data, check.alg)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "jwt",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "cidr") {
        if (!isValidCidr(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cidr",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64") {
        if (!base64Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "base64url") {
        if (!base64urlRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _regex(regex, validation, message) {
    return this.refinement((data) => regex.test(data), {
      validation,
      code: ZodIssueCode.invalid_string,
      ...errorUtil.errToObj(message)
    });
  }
  _addCheck(check) {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  email(message) {
    return this._addCheck({ kind: "email", ...errorUtil.errToObj(message) });
  }
  url(message) {
    return this._addCheck({ kind: "url", ...errorUtil.errToObj(message) });
  }
  emoji(message) {
    return this._addCheck({ kind: "emoji", ...errorUtil.errToObj(message) });
  }
  uuid(message) {
    return this._addCheck({ kind: "uuid", ...errorUtil.errToObj(message) });
  }
  nanoid(message) {
    return this._addCheck({ kind: "nanoid", ...errorUtil.errToObj(message) });
  }
  cuid(message) {
    return this._addCheck({ kind: "cuid", ...errorUtil.errToObj(message) });
  }
  cuid2(message) {
    return this._addCheck({ kind: "cuid2", ...errorUtil.errToObj(message) });
  }
  ulid(message) {
    return this._addCheck({ kind: "ulid", ...errorUtil.errToObj(message) });
  }
  base64(message) {
    return this._addCheck({ kind: "base64", ...errorUtil.errToObj(message) });
  }
  base64url(message) {
    return this._addCheck({
      kind: "base64url",
      ...errorUtil.errToObj(message)
    });
  }
  jwt(options) {
    return this._addCheck({ kind: "jwt", ...errorUtil.errToObj(options) });
  }
  ip(options) {
    return this._addCheck({ kind: "ip", ...errorUtil.errToObj(options) });
  }
  cidr(options) {
    return this._addCheck({ kind: "cidr", ...errorUtil.errToObj(options) });
  }
  datetime(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "datetime",
        precision: null,
        offset: false,
        local: false,
        message: options
      });
    }
    return this._addCheck({
      kind: "datetime",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      offset: options?.offset ?? false,
      local: options?.local ?? false,
      ...errorUtil.errToObj(options?.message)
    });
  }
  date(message) {
    return this._addCheck({ kind: "date", message });
  }
  time(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "time",
        precision: null,
        message: options
      });
    }
    return this._addCheck({
      kind: "time",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      ...errorUtil.errToObj(options?.message)
    });
  }
  duration(message) {
    return this._addCheck({ kind: "duration", ...errorUtil.errToObj(message) });
  }
  regex(regex, message) {
    return this._addCheck({
      kind: "regex",
      regex,
      ...errorUtil.errToObj(message)
    });
  }
  includes(value, options) {
    return this._addCheck({
      kind: "includes",
      value,
      position: options?.position,
      ...errorUtil.errToObj(options?.message)
    });
  }
  startsWith(value, message) {
    return this._addCheck({
      kind: "startsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  endsWith(value, message) {
    return this._addCheck({
      kind: "endsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  min(minLength, message) {
    return this._addCheck({
      kind: "min",
      value: minLength,
      ...errorUtil.errToObj(message)
    });
  }
  max(maxLength, message) {
    return this._addCheck({
      kind: "max",
      value: maxLength,
      ...errorUtil.errToObj(message)
    });
  }
  length(len, message) {
    return this._addCheck({
      kind: "length",
      value: len,
      ...errorUtil.errToObj(message)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(message) {
    return this.min(1, errorUtil.errToObj(message));
  }
  trim() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toUpperCase" }]
    });
  }
  get isDatetime() {
    return !!this._def.checks.find((ch) => ch.kind === "datetime");
  }
  get isDate() {
    return !!this._def.checks.find((ch) => ch.kind === "date");
  }
  get isTime() {
    return !!this._def.checks.find((ch) => ch.kind === "time");
  }
  get isDuration() {
    return !!this._def.checks.find((ch) => ch.kind === "duration");
  }
  get isEmail() {
    return !!this._def.checks.find((ch) => ch.kind === "email");
  }
  get isURL() {
    return !!this._def.checks.find((ch) => ch.kind === "url");
  }
  get isEmoji() {
    return !!this._def.checks.find((ch) => ch.kind === "emoji");
  }
  get isUUID() {
    return !!this._def.checks.find((ch) => ch.kind === "uuid");
  }
  get isNANOID() {
    return !!this._def.checks.find((ch) => ch.kind === "nanoid");
  }
  get isCUID() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid");
  }
  get isCUID2() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid2");
  }
  get isULID() {
    return !!this._def.checks.find((ch) => ch.kind === "ulid");
  }
  get isIP() {
    return !!this._def.checks.find((ch) => ch.kind === "ip");
  }
  get isCIDR() {
    return !!this._def.checks.find((ch) => ch.kind === "cidr");
  }
  get isBase64() {
    return !!this._def.checks.find((ch) => ch.kind === "base64");
  }
  get isBase64url() {
    return !!this._def.checks.find((ch) => ch.kind === "base64url");
  }
  get minLength() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxLength() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodString.create = (params) => {
  return new ZodString({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodString,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
function floatSafeRemainder(val, step) {
  const valDecCount = (val.toString().split(".")[1] || "").length;
  const stepDecCount = (step.toString().split(".")[1] || "").length;
  const decCount = valDecCount > stepDecCount ? valDecCount : stepDecCount;
  const valInt = Number.parseInt(val.toFixed(decCount).replace(".", ""));
  const stepInt = Number.parseInt(step.toFixed(decCount).replace(".", ""));
  return valInt % stepInt / 10 ** decCount;
}
var ZodNumber = class _ZodNumber extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
    this.step = this.multipleOf;
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = Number(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.number) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.number,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "int") {
        if (!util.isInteger(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_type,
            expected: "integer",
            received: "float",
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (floatSafeRemainder(input.data, check.value) !== 0) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "finite") {
        if (!Number.isFinite(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_finite,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodNumber({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodNumber({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  int(message) {
    return this._addCheck({
      kind: "int",
      message: errorUtil.toString(message)
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  finite(message) {
    return this._addCheck({
      kind: "finite",
      message: errorUtil.toString(message)
    });
  }
  safe(message) {
    return this._addCheck({
      kind: "min",
      inclusive: true,
      value: Number.MIN_SAFE_INTEGER,
      message: errorUtil.toString(message)
    })._addCheck({
      kind: "max",
      inclusive: true,
      value: Number.MAX_SAFE_INTEGER,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
  get isInt() {
    return !!this._def.checks.find((ch) => ch.kind === "int" || ch.kind === "multipleOf" && util.isInteger(ch.value));
  }
  get isFinite() {
    let max = null;
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "finite" || ch.kind === "int" || ch.kind === "multipleOf") {
        return true;
      } else if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      } else if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return Number.isFinite(min) && Number.isFinite(max);
  }
};
ZodNumber.create = (params) => {
  return new ZodNumber({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodNumber,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodBigInt = class _ZodBigInt extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
  }
  _parse(input) {
    if (this._def.coerce) {
      try {
        input.data = BigInt(input.data);
      } catch {
        return this._getInvalidInput(input);
      }
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.bigint) {
      return this._getInvalidInput(input);
    }
    let ctx = void 0;
    const status = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            type: "bigint",
            minimum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            type: "bigint",
            maximum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (input.data % check.value !== BigInt(0)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status.value, value: input.data };
  }
  _getInvalidInput(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.bigint,
      received: ctx.parsedType
    });
    return INVALID;
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodBigInt({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodBigInt({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodBigInt.create = (params) => {
  return new ZodBigInt({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodBigInt,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
var ZodBoolean = class extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = Boolean(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.boolean) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.boolean,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodBoolean.create = (params) => {
  return new ZodBoolean({
    typeName: ZodFirstPartyTypeKind.ZodBoolean,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodDate = class _ZodDate extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = new Date(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.date) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.date,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    if (Number.isNaN(input.data.getTime())) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_date
      });
      return INVALID;
    }
    const status = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.getTime() < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            message: check.message,
            inclusive: true,
            exact: false,
            minimum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.getTime() > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            message: check.message,
            inclusive: true,
            exact: false,
            maximum: check.value,
            type: "date"
          });
          status.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return {
      status: status.value,
      value: new Date(input.data.getTime())
    };
  }
  _addCheck(check) {
    return new _ZodDate({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  min(minDate, message) {
    return this._addCheck({
      kind: "min",
      value: minDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  max(maxDate, message) {
    return this._addCheck({
      kind: "max",
      value: maxDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  get minDate() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min != null ? new Date(min) : null;
  }
  get maxDate() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max != null ? new Date(max) : null;
  }
};
ZodDate.create = (params) => {
  return new ZodDate({
    checks: [],
    coerce: params?.coerce || false,
    typeName: ZodFirstPartyTypeKind.ZodDate,
    ...processCreateParams(params)
  });
};
var ZodSymbol = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.symbol) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.symbol,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodSymbol.create = (params) => {
  return new ZodSymbol({
    typeName: ZodFirstPartyTypeKind.ZodSymbol,
    ...processCreateParams(params)
  });
};
var ZodUndefined = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.undefined,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodUndefined.create = (params) => {
  return new ZodUndefined({
    typeName: ZodFirstPartyTypeKind.ZodUndefined,
    ...processCreateParams(params)
  });
};
var ZodNull = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.null) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.null,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodNull.create = (params) => {
  return new ZodNull({
    typeName: ZodFirstPartyTypeKind.ZodNull,
    ...processCreateParams(params)
  });
};
var ZodAny = class extends ZodType {
  constructor() {
    super(...arguments);
    this._any = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodAny.create = (params) => {
  return new ZodAny({
    typeName: ZodFirstPartyTypeKind.ZodAny,
    ...processCreateParams(params)
  });
};
var ZodUnknown = class extends ZodType {
  constructor() {
    super(...arguments);
    this._unknown = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodUnknown.create = (params) => {
  return new ZodUnknown({
    typeName: ZodFirstPartyTypeKind.ZodUnknown,
    ...processCreateParams(params)
  });
};
var ZodNever = class extends ZodType {
  _parse(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.never,
      received: ctx.parsedType
    });
    return INVALID;
  }
};
ZodNever.create = (params) => {
  return new ZodNever({
    typeName: ZodFirstPartyTypeKind.ZodNever,
    ...processCreateParams(params)
  });
};
var ZodVoid = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.void,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodVoid.create = (params) => {
  return new ZodVoid({
    typeName: ZodFirstPartyTypeKind.ZodVoid,
    ...processCreateParams(params)
  });
};
var ZodArray = class _ZodArray extends ZodType {
  _parse(input) {
    const { ctx, status } = this._processInputParams(input);
    const def = this._def;
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (def.exactLength !== null) {
      const tooBig = ctx.data.length > def.exactLength.value;
      const tooSmall = ctx.data.length < def.exactLength.value;
      if (tooBig || tooSmall) {
        addIssueToContext(ctx, {
          code: tooBig ? ZodIssueCode.too_big : ZodIssueCode.too_small,
          minimum: tooSmall ? def.exactLength.value : void 0,
          maximum: tooBig ? def.exactLength.value : void 0,
          type: "array",
          inclusive: true,
          exact: true,
          message: def.exactLength.message
        });
        status.dirty();
      }
    }
    if (def.minLength !== null) {
      if (ctx.data.length < def.minLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.minLength.message
        });
        status.dirty();
      }
    }
    if (def.maxLength !== null) {
      if (ctx.data.length > def.maxLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.maxLength.message
        });
        status.dirty();
      }
    }
    if (ctx.common.async) {
      return Promise.all([...ctx.data].map((item, i) => {
        return def.type._parseAsync(new ParseInputLazyPath(ctx, item, ctx.path, i));
      })).then((result2) => {
        return ParseStatus.mergeArray(status, result2);
      });
    }
    const result = [...ctx.data].map((item, i) => {
      return def.type._parseSync(new ParseInputLazyPath(ctx, item, ctx.path, i));
    });
    return ParseStatus.mergeArray(status, result);
  }
  get element() {
    return this._def.type;
  }
  min(minLength, message) {
    return new _ZodArray({
      ...this._def,
      minLength: { value: minLength, message: errorUtil.toString(message) }
    });
  }
  max(maxLength, message) {
    return new _ZodArray({
      ...this._def,
      maxLength: { value: maxLength, message: errorUtil.toString(message) }
    });
  }
  length(len, message) {
    return new _ZodArray({
      ...this._def,
      exactLength: { value: len, message: errorUtil.toString(message) }
    });
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodArray.create = (schema, params) => {
  return new ZodArray({
    type: schema,
    minLength: null,
    maxLength: null,
    exactLength: null,
    typeName: ZodFirstPartyTypeKind.ZodArray,
    ...processCreateParams(params)
  });
};
function deepPartialify(schema) {
  if (schema instanceof ZodObject) {
    const newShape = {};
    for (const key in schema.shape) {
      const fieldSchema = schema.shape[key];
      newShape[key] = ZodOptional.create(deepPartialify(fieldSchema));
    }
    return new ZodObject({
      ...schema._def,
      shape: () => newShape
    });
  } else if (schema instanceof ZodArray) {
    return new ZodArray({
      ...schema._def,
      type: deepPartialify(schema.element)
    });
  } else if (schema instanceof ZodOptional) {
    return ZodOptional.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodNullable) {
    return ZodNullable.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodTuple) {
    return ZodTuple.create(schema.items.map((item) => deepPartialify(item)));
  } else {
    return schema;
  }
}
var ZodObject = class _ZodObject extends ZodType {
  constructor() {
    super(...arguments);
    this._cached = null;
    this.nonstrict = this.passthrough;
    this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const shape = this._def.shape();
    const keys = util.objectKeys(shape);
    this._cached = { shape, keys };
    return this._cached;
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.object) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const { status, ctx } = this._processInputParams(input);
    const { shape, keys: shapeKeys } = this._getCached();
    const extraKeys = [];
    if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
      for (const key in ctx.data) {
        if (!shapeKeys.includes(key)) {
          extraKeys.push(key);
        }
      }
    }
    const pairs = [];
    for (const key of shapeKeys) {
      const keyValidator = shape[key];
      const value = ctx.data[key];
      pairs.push({
        key: { status: "valid", value: key },
        value: keyValidator._parse(new ParseInputLazyPath(ctx, value, ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (this._def.catchall instanceof ZodNever) {
      const unknownKeys = this._def.unknownKeys;
      if (unknownKeys === "passthrough") {
        for (const key of extraKeys) {
          pairs.push({
            key: { status: "valid", value: key },
            value: { status: "valid", value: ctx.data[key] }
          });
        }
      } else if (unknownKeys === "strict") {
        if (extraKeys.length > 0) {
          addIssueToContext(ctx, {
            code: ZodIssueCode.unrecognized_keys,
            keys: extraKeys
          });
          status.dirty();
        }
      } else if (unknownKeys === "strip") {
      } else {
        throw new Error(`Internal ZodObject error: invalid unknownKeys value.`);
      }
    } else {
      const catchall = this._def.catchall;
      for (const key of extraKeys) {
        const value = ctx.data[key];
        pairs.push({
          key: { status: "valid", value: key },
          value: catchall._parse(
            new ParseInputLazyPath(ctx, value, ctx.path, key)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: key in ctx.data
        });
      }
    }
    if (ctx.common.async) {
      return Promise.resolve().then(async () => {
        const syncPairs = [];
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          syncPairs.push({
            key,
            value,
            alwaysSet: pair.alwaysSet
          });
        }
        return syncPairs;
      }).then((syncPairs) => {
        return ParseStatus.mergeObjectSync(status, syncPairs);
      });
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get shape() {
    return this._def.shape();
  }
  strict(message) {
    errorUtil.errToObj;
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strict",
      ...message !== void 0 ? {
        errorMap: (issue, ctx) => {
          const defaultError = this._def.errorMap?.(issue, ctx).message ?? ctx.defaultError;
          if (issue.code === "unrecognized_keys")
            return {
              message: errorUtil.errToObj(message).message ?? defaultError
            };
          return {
            message: defaultError
          };
        }
      } : {}
    });
  }
  strip() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "passthrough"
    });
  }
  // const AugmentFactory =
  //   <Def extends ZodObjectDef>(def: Def) =>
  //   <Augmentation extends ZodRawShape>(
  //     augmentation: Augmentation
  //   ): ZodObject<
  //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
  //     Def["unknownKeys"],
  //     Def["catchall"]
  //   > => {
  //     return new ZodObject({
  //       ...def,
  //       shape: () => ({
  //         ...def.shape(),
  //         ...augmentation,
  //       }),
  //     }) as any;
  //   };
  extend(augmentation) {
    return new _ZodObject({
      ...this._def,
      shape: () => ({
        ...this._def.shape(),
        ...augmentation
      })
    });
  }
  /**
   * Prior to zod@1.0.12 there was a bug in the
   * inferred type of merged objects. Please
   * upgrade if you are experiencing issues.
   */
  merge(merging) {
    const merged = new _ZodObject({
      unknownKeys: merging._def.unknownKeys,
      catchall: merging._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...merging._def.shape()
      }),
      typeName: ZodFirstPartyTypeKind.ZodObject
    });
    return merged;
  }
  // merge<
  //   Incoming extends AnyZodObject,
  //   Augmentation extends Incoming["shape"],
  //   NewOutput extends {
  //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
  //       ? Augmentation[k]["_output"]
  //       : k extends keyof Output
  //       ? Output[k]
  //       : never;
  //   },
  //   NewInput extends {
  //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
  //       ? Augmentation[k]["_input"]
  //       : k extends keyof Input
  //       ? Input[k]
  //       : never;
  //   }
  // >(
  //   merging: Incoming
  // ): ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"],
  //   NewOutput,
  //   NewInput
  // > {
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  setKey(key, schema) {
    return this.augment({ [key]: schema });
  }
  // merge<Incoming extends AnyZodObject>(
  //   merging: Incoming
  // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
  // ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"]
  // > {
  //   // const mergedShape = objectUtil.mergeShapes(
  //   //   this._def.shape(),
  //   //   merging._def.shape()
  //   // );
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  catchall(index) {
    return new _ZodObject({
      ...this._def,
      catchall: index
    });
  }
  pick(mask) {
    const shape = {};
    for (const key of util.objectKeys(mask)) {
      if (mask[key] && this.shape[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  omit(mask) {
    const shape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (!mask[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return deepPartialify(this);
  }
  partial(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      const fieldSchema = this.shape[key];
      if (mask && !mask[key]) {
        newShape[key] = fieldSchema;
      } else {
        newShape[key] = fieldSchema.optional();
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  required(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (mask && !mask[key]) {
        newShape[key] = this.shape[key];
      } else {
        const fieldSchema = this.shape[key];
        let newField = fieldSchema;
        while (newField instanceof ZodOptional) {
          newField = newField._def.innerType;
        }
        newShape[key] = newField;
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  keyof() {
    return createZodEnum(util.objectKeys(this.shape));
  }
};
ZodObject.create = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.strictCreate = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strict",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.lazycreate = (shape, params) => {
  return new ZodObject({
    shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
var ZodUnion = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const options = this._def.options;
    function handleResults(results) {
      for (const result of results) {
        if (result.result.status === "valid") {
          return result.result;
        }
      }
      for (const result of results) {
        if (result.result.status === "dirty") {
          ctx.common.issues.push(...result.ctx.common.issues);
          return result.result;
        }
      }
      const unionErrors = results.map((result) => new ZodError(result.ctx.common.issues));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return Promise.all(options.map(async (option) => {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await option._parseAsync({
            data: ctx.data,
            path: ctx.path,
            parent: childCtx
          }),
          ctx: childCtx
        };
      })).then(handleResults);
    } else {
      let dirty = void 0;
      const issues = [];
      for (const option of options) {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        const result = option._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: childCtx
        });
        if (result.status === "valid") {
          return result;
        } else if (result.status === "dirty" && !dirty) {
          dirty = { result, ctx: childCtx };
        }
        if (childCtx.common.issues.length) {
          issues.push(childCtx.common.issues);
        }
      }
      if (dirty) {
        ctx.common.issues.push(...dirty.ctx.common.issues);
        return dirty.result;
      }
      const unionErrors = issues.map((issues2) => new ZodError(issues2));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
  }
  get options() {
    return this._def.options;
  }
};
ZodUnion.create = (types, params) => {
  return new ZodUnion({
    options: types,
    typeName: ZodFirstPartyTypeKind.ZodUnion,
    ...processCreateParams(params)
  });
};
var getDiscriminator = (type) => {
  if (type instanceof ZodLazy) {
    return getDiscriminator(type.schema);
  } else if (type instanceof ZodEffects) {
    return getDiscriminator(type.innerType());
  } else if (type instanceof ZodLiteral) {
    return [type.value];
  } else if (type instanceof ZodEnum) {
    return type.options;
  } else if (type instanceof ZodNativeEnum) {
    return util.objectValues(type.enum);
  } else if (type instanceof ZodDefault) {
    return getDiscriminator(type._def.innerType);
  } else if (type instanceof ZodUndefined) {
    return [void 0];
  } else if (type instanceof ZodNull) {
    return [null];
  } else if (type instanceof ZodOptional) {
    return [void 0, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodNullable) {
    return [null, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodBranded) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodReadonly) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodCatch) {
    return getDiscriminator(type._def.innerType);
  } else {
    return [];
  }
};
var ZodDiscriminatedUnion = class _ZodDiscriminatedUnion extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const discriminator = this.discriminator;
    const discriminatorValue = ctx.data[discriminator];
    const option = this.optionsMap.get(discriminatorValue);
    if (!option) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union_discriminator,
        options: Array.from(this.optionsMap.keys()),
        path: [discriminator]
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return option._parseAsync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    } else {
      return option._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    }
  }
  get discriminator() {
    return this._def.discriminator;
  }
  get options() {
    return this._def.options;
  }
  get optionsMap() {
    return this._def.optionsMap;
  }
  /**
   * The constructor of the discriminated union schema. Its behaviour is very similar to that of the normal z.union() constructor.
   * However, it only allows a union of objects, all of which need to share a discriminator property. This property must
   * have a different value for each object in the union.
   * @param discriminator the name of the discriminator property
   * @param types an array of object schemas
   * @param params
   */
  static create(discriminator, options, params) {
    const optionsMap = /* @__PURE__ */ new Map();
    for (const type of options) {
      const discriminatorValues = getDiscriminator(type.shape[discriminator]);
      if (!discriminatorValues.length) {
        throw new Error(`A discriminator value for key \`${discriminator}\` could not be extracted from all schema options`);
      }
      for (const value of discriminatorValues) {
        if (optionsMap.has(value)) {
          throw new Error(`Discriminator property ${String(discriminator)} has duplicate value ${String(value)}`);
        }
        optionsMap.set(value, type);
      }
    }
    return new _ZodDiscriminatedUnion({
      typeName: ZodFirstPartyTypeKind.ZodDiscriminatedUnion,
      discriminator,
      options,
      optionsMap,
      ...processCreateParams(params)
    });
  }
};
function mergeValues(a, b) {
  const aType = getParsedType(a);
  const bType = getParsedType(b);
  if (a === b) {
    return { valid: true, data: a };
  } else if (aType === ZodParsedType.object && bType === ZodParsedType.object) {
    const bKeys = util.objectKeys(b);
    const sharedKeys = util.objectKeys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  } else if (aType === ZodParsedType.array && bType === ZodParsedType.array) {
    if (a.length !== b.length) {
      return { valid: false };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  } else if (aType === ZodParsedType.date && bType === ZodParsedType.date && +a === +b) {
    return { valid: true, data: a };
  } else {
    return { valid: false };
  }
}
var ZodIntersection = class extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const handleParsed = (parsedLeft, parsedRight) => {
      if (isAborted(parsedLeft) || isAborted(parsedRight)) {
        return INVALID;
      }
      const merged = mergeValues(parsedLeft.value, parsedRight.value);
      if (!merged.valid) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.invalid_intersection_types
        });
        return INVALID;
      }
      if (isDirty(parsedLeft) || isDirty(parsedRight)) {
        status.dirty();
      }
      return { status: status.value, value: merged.data };
    };
    if (ctx.common.async) {
      return Promise.all([
        this._def.left._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        }),
        this._def.right._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        })
      ]).then(([left, right]) => handleParsed(left, right));
    } else {
      return handleParsed(this._def.left._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }), this._def.right._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }));
    }
  }
};
ZodIntersection.create = (left, right, params) => {
  return new ZodIntersection({
    left,
    right,
    typeName: ZodFirstPartyTypeKind.ZodIntersection,
    ...processCreateParams(params)
  });
};
var ZodTuple = class _ZodTuple extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (ctx.data.length < this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_small,
        minimum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      return INVALID;
    }
    const rest = this._def.rest;
    if (!rest && ctx.data.length > this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_big,
        maximum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      status.dirty();
    }
    const items = [...ctx.data].map((item, itemIndex) => {
      const schema = this._def.items[itemIndex] || this._def.rest;
      if (!schema)
        return null;
      return schema._parse(new ParseInputLazyPath(ctx, item, ctx.path, itemIndex));
    }).filter((x) => !!x);
    if (ctx.common.async) {
      return Promise.all(items).then((results) => {
        return ParseStatus.mergeArray(status, results);
      });
    } else {
      return ParseStatus.mergeArray(status, items);
    }
  }
  get items() {
    return this._def.items;
  }
  rest(rest) {
    return new _ZodTuple({
      ...this._def,
      rest
    });
  }
};
ZodTuple.create = (schemas, params) => {
  if (!Array.isArray(schemas)) {
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  }
  return new ZodTuple({
    items: schemas,
    typeName: ZodFirstPartyTypeKind.ZodTuple,
    rest: null,
    ...processCreateParams(params)
  });
};
var ZodRecord = class _ZodRecord extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const pairs = [];
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    for (const key in ctx.data) {
      pairs.push({
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, key)),
        value: valueType._parse(new ParseInputLazyPath(ctx, ctx.data[key], ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (ctx.common.async) {
      return ParseStatus.mergeObjectAsync(status, pairs);
    } else {
      return ParseStatus.mergeObjectSync(status, pairs);
    }
  }
  get element() {
    return this._def.valueType;
  }
  static create(first, second, third) {
    if (second instanceof ZodType) {
      return new _ZodRecord({
        keyType: first,
        valueType: second,
        typeName: ZodFirstPartyTypeKind.ZodRecord,
        ...processCreateParams(third)
      });
    }
    return new _ZodRecord({
      keyType: ZodString.create(),
      valueType: first,
      typeName: ZodFirstPartyTypeKind.ZodRecord,
      ...processCreateParams(second)
    });
  }
};
var ZodMap = class extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.map) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.map,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    const pairs = [...ctx.data.entries()].map(([key, value], index) => {
      return {
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, [index, "key"])),
        value: valueType._parse(new ParseInputLazyPath(ctx, value, ctx.path, [index, "value"]))
      };
    });
    if (ctx.common.async) {
      const finalMap = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          if (key.status === "aborted" || value.status === "aborted") {
            return INVALID;
          }
          if (key.status === "dirty" || value.status === "dirty") {
            status.dirty();
          }
          finalMap.set(key.value, value.value);
        }
        return { status: status.value, value: finalMap };
      });
    } else {
      const finalMap = /* @__PURE__ */ new Map();
      for (const pair of pairs) {
        const key = pair.key;
        const value = pair.value;
        if (key.status === "aborted" || value.status === "aborted") {
          return INVALID;
        }
        if (key.status === "dirty" || value.status === "dirty") {
          status.dirty();
        }
        finalMap.set(key.value, value.value);
      }
      return { status: status.value, value: finalMap };
    }
  }
};
ZodMap.create = (keyType, valueType, params) => {
  return new ZodMap({
    valueType,
    keyType,
    typeName: ZodFirstPartyTypeKind.ZodMap,
    ...processCreateParams(params)
  });
};
var ZodSet = class _ZodSet extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.set) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.set,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const def = this._def;
    if (def.minSize !== null) {
      if (ctx.data.size < def.minSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.minSize.message
        });
        status.dirty();
      }
    }
    if (def.maxSize !== null) {
      if (ctx.data.size > def.maxSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.maxSize.message
        });
        status.dirty();
      }
    }
    const valueType = this._def.valueType;
    function finalizeSet(elements2) {
      const parsedSet = /* @__PURE__ */ new Set();
      for (const element of elements2) {
        if (element.status === "aborted")
          return INVALID;
        if (element.status === "dirty")
          status.dirty();
        parsedSet.add(element.value);
      }
      return { status: status.value, value: parsedSet };
    }
    const elements = [...ctx.data.values()].map((item, i) => valueType._parse(new ParseInputLazyPath(ctx, item, ctx.path, i)));
    if (ctx.common.async) {
      return Promise.all(elements).then((elements2) => finalizeSet(elements2));
    } else {
      return finalizeSet(elements);
    }
  }
  min(minSize, message) {
    return new _ZodSet({
      ...this._def,
      minSize: { value: minSize, message: errorUtil.toString(message) }
    });
  }
  max(maxSize, message) {
    return new _ZodSet({
      ...this._def,
      maxSize: { value: maxSize, message: errorUtil.toString(message) }
    });
  }
  size(size, message) {
    return this.min(size, message).max(size, message);
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodSet.create = (valueType, params) => {
  return new ZodSet({
    valueType,
    minSize: null,
    maxSize: null,
    typeName: ZodFirstPartyTypeKind.ZodSet,
    ...processCreateParams(params)
  });
};
var ZodFunction = class _ZodFunction extends ZodType {
  constructor() {
    super(...arguments);
    this.validate = this.implement;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.function) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.function,
        received: ctx.parsedType
      });
      return INVALID;
    }
    function makeArgsIssue(args, error) {
      return makeIssue({
        data: args,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_arguments,
          argumentsError: error
        }
      });
    }
    function makeReturnsIssue(returns, error) {
      return makeIssue({
        data: returns,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_return_type,
          returnTypeError: error
        }
      });
    }
    const params = { errorMap: ctx.common.contextualErrorMap };
    const fn = ctx.data;
    if (this._def.returns instanceof ZodPromise) {
      const me = this;
      return OK(async function(...args) {
        const error = new ZodError([]);
        const parsedArgs = await me._def.args.parseAsync(args, params).catch((e) => {
          error.addIssue(makeArgsIssue(args, e));
          throw error;
        });
        const result = await Reflect.apply(fn, this, parsedArgs);
        const parsedReturns = await me._def.returns._def.type.parseAsync(result, params).catch((e) => {
          error.addIssue(makeReturnsIssue(result, e));
          throw error;
        });
        return parsedReturns;
      });
    } else {
      const me = this;
      return OK(function(...args) {
        const parsedArgs = me._def.args.safeParse(args, params);
        if (!parsedArgs.success) {
          throw new ZodError([makeArgsIssue(args, parsedArgs.error)]);
        }
        const result = Reflect.apply(fn, this, parsedArgs.data);
        const parsedReturns = me._def.returns.safeParse(result, params);
        if (!parsedReturns.success) {
          throw new ZodError([makeReturnsIssue(result, parsedReturns.error)]);
        }
        return parsedReturns.data;
      });
    }
  }
  parameters() {
    return this._def.args;
  }
  returnType() {
    return this._def.returns;
  }
  args(...items) {
    return new _ZodFunction({
      ...this._def,
      args: ZodTuple.create(items).rest(ZodUnknown.create())
    });
  }
  returns(returnType) {
    return new _ZodFunction({
      ...this._def,
      returns: returnType
    });
  }
  implement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  strictImplement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  static create(args, returns, params) {
    return new _ZodFunction({
      args: args ? args : ZodTuple.create([]).rest(ZodUnknown.create()),
      returns: returns || ZodUnknown.create(),
      typeName: ZodFirstPartyTypeKind.ZodFunction,
      ...processCreateParams(params)
    });
  }
};
var ZodLazy = class extends ZodType {
  get schema() {
    return this._def.getter();
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const lazySchema = this._def.getter();
    return lazySchema._parse({ data: ctx.data, path: ctx.path, parent: ctx });
  }
};
ZodLazy.create = (getter, params) => {
  return new ZodLazy({
    getter,
    typeName: ZodFirstPartyTypeKind.ZodLazy,
    ...processCreateParams(params)
  });
};
var ZodLiteral = class extends ZodType {
  _parse(input) {
    if (input.data !== this._def.value) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_literal,
        expected: this._def.value
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
  get value() {
    return this._def.value;
  }
};
ZodLiteral.create = (value, params) => {
  return new ZodLiteral({
    value,
    typeName: ZodFirstPartyTypeKind.ZodLiteral,
    ...processCreateParams(params)
  });
};
function createZodEnum(values, params) {
  return new ZodEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodEnum,
    ...processCreateParams(params)
  });
}
var ZodEnum = class _ZodEnum extends ZodType {
  _parse(input) {
    if (typeof input.data !== "string") {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(this._def.values);
    }
    if (!this._cache.has(input.data)) {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get options() {
    return this._def.values;
  }
  get enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Values() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  extract(values, newDef = this._def) {
    return _ZodEnum.create(values, {
      ...this._def,
      ...newDef
    });
  }
  exclude(values, newDef = this._def) {
    return _ZodEnum.create(this.options.filter((opt) => !values.includes(opt)), {
      ...this._def,
      ...newDef
    });
  }
};
ZodEnum.create = createZodEnum;
var ZodNativeEnum = class extends ZodType {
  _parse(input) {
    const nativeEnumValues = util.getValidEnumValues(this._def.values);
    const ctx = this._getOrReturnCtx(input);
    if (ctx.parsedType !== ZodParsedType.string && ctx.parsedType !== ZodParsedType.number) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(util.getValidEnumValues(this._def.values));
    }
    if (!this._cache.has(input.data)) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get enum() {
    return this._def.values;
  }
};
ZodNativeEnum.create = (values, params) => {
  return new ZodNativeEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodNativeEnum,
    ...processCreateParams(params)
  });
};
var ZodPromise = class extends ZodType {
  unwrap() {
    return this._def.type;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.promise && ctx.common.async === false) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.promise,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const promisified = ctx.parsedType === ZodParsedType.promise ? ctx.data : Promise.resolve(ctx.data);
    return OK(promisified.then((data) => {
      return this._def.type.parseAsync(data, {
        path: ctx.path,
        errorMap: ctx.common.contextualErrorMap
      });
    }));
  }
};
ZodPromise.create = (schema, params) => {
  return new ZodPromise({
    type: schema,
    typeName: ZodFirstPartyTypeKind.ZodPromise,
    ...processCreateParams(params)
  });
};
var ZodEffects = class extends ZodType {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === ZodFirstPartyTypeKind.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    const effect = this._def.effect || null;
    const checkCtx = {
      addIssue: (arg) => {
        addIssueToContext(ctx, arg);
        if (arg.fatal) {
          status.abort();
        } else {
          status.dirty();
        }
      },
      get path() {
        return ctx.path;
      }
    };
    checkCtx.addIssue = checkCtx.addIssue.bind(checkCtx);
    if (effect.type === "preprocess") {
      const processed = effect.transform(ctx.data, checkCtx);
      if (ctx.common.async) {
        return Promise.resolve(processed).then(async (processed2) => {
          if (status.value === "aborted")
            return INVALID;
          const result = await this._def.schema._parseAsync({
            data: processed2,
            path: ctx.path,
            parent: ctx
          });
          if (result.status === "aborted")
            return INVALID;
          if (result.status === "dirty")
            return DIRTY(result.value);
          if (status.value === "dirty")
            return DIRTY(result.value);
          return result;
        });
      } else {
        if (status.value === "aborted")
          return INVALID;
        const result = this._def.schema._parseSync({
          data: processed,
          path: ctx.path,
          parent: ctx
        });
        if (result.status === "aborted")
          return INVALID;
        if (result.status === "dirty")
          return DIRTY(result.value);
        if (status.value === "dirty")
          return DIRTY(result.value);
        return result;
      }
    }
    if (effect.type === "refinement") {
      const executeRefinement = (acc) => {
        const result = effect.refinement(acc, checkCtx);
        if (ctx.common.async) {
          return Promise.resolve(result);
        }
        if (result instanceof Promise) {
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        }
        return acc;
      };
      if (ctx.common.async === false) {
        const inner = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inner.status === "aborted")
          return INVALID;
        if (inner.status === "dirty")
          status.dirty();
        executeRefinement(inner.value);
        return { status: status.value, value: inner.value };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((inner) => {
          if (inner.status === "aborted")
            return INVALID;
          if (inner.status === "dirty")
            status.dirty();
          return executeRefinement(inner.value).then(() => {
            return { status: status.value, value: inner.value };
          });
        });
      }
    }
    if (effect.type === "transform") {
      if (ctx.common.async === false) {
        const base = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (!isValid(base))
          return INVALID;
        const result = effect.transform(base.value, checkCtx);
        if (result instanceof Promise) {
          throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
        }
        return { status: status.value, value: result };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base) => {
          if (!isValid(base))
            return INVALID;
          return Promise.resolve(effect.transform(base.value, checkCtx)).then((result) => ({
            status: status.value,
            value: result
          }));
        });
      }
    }
    util.assertNever(effect);
  }
};
ZodEffects.create = (schema, effect, params) => {
  return new ZodEffects({
    schema,
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    effect,
    ...processCreateParams(params)
  });
};
ZodEffects.createWithPreprocess = (preprocess, schema, params) => {
  return new ZodEffects({
    schema,
    effect: { type: "preprocess", transform: preprocess },
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    ...processCreateParams(params)
  });
};
var ZodOptional = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.undefined) {
      return OK(void 0);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodOptional.create = (type, params) => {
  return new ZodOptional({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodOptional,
    ...processCreateParams(params)
  });
};
var ZodNullable = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.null) {
      return OK(null);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodNullable.create = (type, params) => {
  return new ZodNullable({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodNullable,
    ...processCreateParams(params)
  });
};
var ZodDefault = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    let data = ctx.data;
    if (ctx.parsedType === ZodParsedType.undefined) {
      data = this._def.defaultValue();
    }
    return this._def.innerType._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
};
ZodDefault.create = (type, params) => {
  return new ZodDefault({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodDefault,
    defaultValue: typeof params.default === "function" ? params.default : () => params.default,
    ...processCreateParams(params)
  });
};
var ZodCatch = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const newCtx = {
      ...ctx,
      common: {
        ...ctx.common,
        issues: []
      }
    };
    const result = this._def.innerType._parse({
      data: newCtx.data,
      path: newCtx.path,
      parent: {
        ...newCtx
      }
    });
    if (isAsync(result)) {
      return result.then((result2) => {
        return {
          status: "valid",
          value: result2.status === "valid" ? result2.value : this._def.catchValue({
            get error() {
              return new ZodError(newCtx.common.issues);
            },
            input: newCtx.data
          })
        };
      });
    } else {
      return {
        status: "valid",
        value: result.status === "valid" ? result.value : this._def.catchValue({
          get error() {
            return new ZodError(newCtx.common.issues);
          },
          input: newCtx.data
        })
      };
    }
  }
  removeCatch() {
    return this._def.innerType;
  }
};
ZodCatch.create = (type, params) => {
  return new ZodCatch({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodCatch,
    catchValue: typeof params.catch === "function" ? params.catch : () => params.catch,
    ...processCreateParams(params)
  });
};
var ZodNaN = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.nan) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.nan,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
};
ZodNaN.create = (params) => {
  return new ZodNaN({
    typeName: ZodFirstPartyTypeKind.ZodNaN,
    ...processCreateParams(params)
  });
};
var BRAND = Symbol("zod_brand");
var ZodBranded = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const data = ctx.data;
    return this._def.type._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  unwrap() {
    return this._def.type;
  }
};
var ZodPipeline = class _ZodPipeline extends ZodType {
  _parse(input) {
    const { status, ctx } = this._processInputParams(input);
    if (ctx.common.async) {
      const handleAsync = async () => {
        const inResult = await this._def.in._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inResult.status === "aborted")
          return INVALID;
        if (inResult.status === "dirty") {
          status.dirty();
          return DIRTY(inResult.value);
        } else {
          return this._def.out._parseAsync({
            data: inResult.value,
            path: ctx.path,
            parent: ctx
          });
        }
      };
      return handleAsync();
    } else {
      const inResult = this._def.in._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
      if (inResult.status === "aborted")
        return INVALID;
      if (inResult.status === "dirty") {
        status.dirty();
        return {
          status: "dirty",
          value: inResult.value
        };
      } else {
        return this._def.out._parseSync({
          data: inResult.value,
          path: ctx.path,
          parent: ctx
        });
      }
    }
  }
  static create(a, b) {
    return new _ZodPipeline({
      in: a,
      out: b,
      typeName: ZodFirstPartyTypeKind.ZodPipeline
    });
  }
};
var ZodReadonly = class extends ZodType {
  _parse(input) {
    const result = this._def.innerType._parse(input);
    const freeze = (data) => {
      if (isValid(data)) {
        data.value = Object.freeze(data.value);
      }
      return data;
    };
    return isAsync(result) ? result.then((data) => freeze(data)) : freeze(result);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodReadonly.create = (type, params) => {
  return new ZodReadonly({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodReadonly,
    ...processCreateParams(params)
  });
};
function cleanParams(params, data) {
  const p = typeof params === "function" ? params(data) : typeof params === "string" ? { message: params } : params;
  const p2 = typeof p === "string" ? { message: p } : p;
  return p2;
}
function custom(check, _params = {}, fatal) {
  if (check)
    return ZodAny.create().superRefine((data, ctx) => {
      const r = check(data);
      if (r instanceof Promise) {
        return r.then((r2) => {
          if (!r2) {
            const params = cleanParams(_params, data);
            const _fatal = params.fatal ?? fatal ?? true;
            ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
          }
        });
      }
      if (!r) {
        const params = cleanParams(_params, data);
        const _fatal = params.fatal ?? fatal ?? true;
        ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
      }
      return;
    });
  return ZodAny.create();
}
var late = {
  object: ZodObject.lazycreate
};
var ZodFirstPartyTypeKind;
(function(ZodFirstPartyTypeKind2) {
  ZodFirstPartyTypeKind2["ZodString"] = "ZodString";
  ZodFirstPartyTypeKind2["ZodNumber"] = "ZodNumber";
  ZodFirstPartyTypeKind2["ZodNaN"] = "ZodNaN";
  ZodFirstPartyTypeKind2["ZodBigInt"] = "ZodBigInt";
  ZodFirstPartyTypeKind2["ZodBoolean"] = "ZodBoolean";
  ZodFirstPartyTypeKind2["ZodDate"] = "ZodDate";
  ZodFirstPartyTypeKind2["ZodSymbol"] = "ZodSymbol";
  ZodFirstPartyTypeKind2["ZodUndefined"] = "ZodUndefined";
  ZodFirstPartyTypeKind2["ZodNull"] = "ZodNull";
  ZodFirstPartyTypeKind2["ZodAny"] = "ZodAny";
  ZodFirstPartyTypeKind2["ZodUnknown"] = "ZodUnknown";
  ZodFirstPartyTypeKind2["ZodNever"] = "ZodNever";
  ZodFirstPartyTypeKind2["ZodVoid"] = "ZodVoid";
  ZodFirstPartyTypeKind2["ZodArray"] = "ZodArray";
  ZodFirstPartyTypeKind2["ZodObject"] = "ZodObject";
  ZodFirstPartyTypeKind2["ZodUnion"] = "ZodUnion";
  ZodFirstPartyTypeKind2["ZodDiscriminatedUnion"] = "ZodDiscriminatedUnion";
  ZodFirstPartyTypeKind2["ZodIntersection"] = "ZodIntersection";
  ZodFirstPartyTypeKind2["ZodTuple"] = "ZodTuple";
  ZodFirstPartyTypeKind2["ZodRecord"] = "ZodRecord";
  ZodFirstPartyTypeKind2["ZodMap"] = "ZodMap";
  ZodFirstPartyTypeKind2["ZodSet"] = "ZodSet";
  ZodFirstPartyTypeKind2["ZodFunction"] = "ZodFunction";
  ZodFirstPartyTypeKind2["ZodLazy"] = "ZodLazy";
  ZodFirstPartyTypeKind2["ZodLiteral"] = "ZodLiteral";
  ZodFirstPartyTypeKind2["ZodEnum"] = "ZodEnum";
  ZodFirstPartyTypeKind2["ZodEffects"] = "ZodEffects";
  ZodFirstPartyTypeKind2["ZodNativeEnum"] = "ZodNativeEnum";
  ZodFirstPartyTypeKind2["ZodOptional"] = "ZodOptional";
  ZodFirstPartyTypeKind2["ZodNullable"] = "ZodNullable";
  ZodFirstPartyTypeKind2["ZodDefault"] = "ZodDefault";
  ZodFirstPartyTypeKind2["ZodCatch"] = "ZodCatch";
  ZodFirstPartyTypeKind2["ZodPromise"] = "ZodPromise";
  ZodFirstPartyTypeKind2["ZodBranded"] = "ZodBranded";
  ZodFirstPartyTypeKind2["ZodPipeline"] = "ZodPipeline";
  ZodFirstPartyTypeKind2["ZodReadonly"] = "ZodReadonly";
})(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));
var instanceOfType = (cls, params = {
  message: `Input not instance of ${cls.name}`
}) => custom((data) => data instanceof cls, params);
var stringType = ZodString.create;
var numberType = ZodNumber.create;
var nanType = ZodNaN.create;
var bigIntType = ZodBigInt.create;
var booleanType = ZodBoolean.create;
var dateType = ZodDate.create;
var symbolType = ZodSymbol.create;
var undefinedType = ZodUndefined.create;
var nullType = ZodNull.create;
var anyType = ZodAny.create;
var unknownType = ZodUnknown.create;
var neverType = ZodNever.create;
var voidType = ZodVoid.create;
var arrayType = ZodArray.create;
var objectType = ZodObject.create;
var strictObjectType = ZodObject.strictCreate;
var unionType = ZodUnion.create;
var discriminatedUnionType = ZodDiscriminatedUnion.create;
var intersectionType = ZodIntersection.create;
var tupleType = ZodTuple.create;
var recordType = ZodRecord.create;
var mapType = ZodMap.create;
var setType = ZodSet.create;
var functionType = ZodFunction.create;
var lazyType = ZodLazy.create;
var literalType = ZodLiteral.create;
var enumType = ZodEnum.create;
var nativeEnumType = ZodNativeEnum.create;
var promiseType = ZodPromise.create;
var effectsType = ZodEffects.create;
var optionalType = ZodOptional.create;
var nullableType = ZodNullable.create;
var preprocessType = ZodEffects.createWithPreprocess;
var pipelineType = ZodPipeline.create;
var ostring = () => stringType().optional();
var onumber = () => numberType().optional();
var oboolean = () => booleanType().optional();
var coerce = {
  string: (arg) => ZodString.create({ ...arg, coerce: true }),
  number: (arg) => ZodNumber.create({ ...arg, coerce: true }),
  boolean: (arg) => ZodBoolean.create({
    ...arg,
    coerce: true
  }),
  bigint: (arg) => ZodBigInt.create({ ...arg, coerce: true }),
  date: (arg) => ZodDate.create({ ...arg, coerce: true })
};
var NEVER = INVALID;

// cooling-platform/src/shared/channels.ts
var CHANNELS = {
  app: {
    info: "app:info",
    backupNow: "app:backupNow",
    backupList: "app:backupList",
    openPath: "app:openPath"
  },
  project: {
    list: "project:list",
    get: "project:get",
    create: "project:create",
    update: "project:update",
    remove: "project:remove"
  },
  attachment: {
    list: "attachment:list",
    add: "attachment:add",
    remove: "attachment:remove",
    reveal: "attachment:reveal",
    setRev: "attachment:setRev"
  },
  drawing: {
    list: "drawing:list",
    create: "drawing:create",
    update: "drawing:update",
    remove: "drawing:remove"
  },
  settings: {
    get: "settings:get",
    set: "settings:set",
    pickRootDir: "settings:pickRootDir",
    pickLibraryRoot: "settings:pickLibraryRoot"
  },
  library: {
    scan: "library:scan",
    stats: "library:stats",
    query: "library:query",
    tree: "library:tree",
    setCategory: "library:setCategory",
    setDirCategory: "library:setDirCategory",
    reveal: "library:reveal",
    open: "library:open",
    exportIndex: "library:exportIndex"
  },
  workspace: {
    list: "workspace:list",
    detail: "workspace:detail",
    create: "workspace:create",
    rename: "workspace:rename",
    remove: "workspace:remove",
    addPaths: "workspace:addPaths",
    pickAndAdd: "workspace:pickAndAdd",
    removeRoot: "workspace:removeRoot",
    rescan: "workspace:rescan",
    query: "workspace:query",
    open: "workspace:open",
    reveal: "workspace:reveal"
  }
};

// cooling-platform/src/main/services/backupService.ts
var import_promises5 = require("fs/promises");
var import_path6 = __toESM(require("path"));

// cooling-platform/src/main/services/settingsService.ts
var import_promises4 = require("fs/promises");
var import_fs = require("fs");
var import_path5 = __toESM(require("path"));
var import_electron3 = require("electron");

// cooling-platform/src/shared/constants.ts
var DEFAULT_ROOT_DIR = "D:\\\u51B7\u5374\u5854\u8D44\u6599";
var DEFAULT_BACKUP_KEEP = 30;
var PROJECT_SUB_DIRS = [
  "01_\u5408\u540C\u4E0E\u6280\u672F\u65B9\u6848",
  "02_\u4E09\u7EF4\u56FE\u7EB8",
  "03_\u62C6\u89E3\u6E05\u5355",
  "04_CAD\u5207\u5272\u6587\u4EF6",
  "05_\u91C7\u8D2D\u6E05\u5355",
  "06_\u7EC4\u88C5\u8BB0\u5F55",
  "99_\u5F52\u6863"
];
var ARCHIVE_DIR = "99_\u5F52\u6863";
var ATTACHMENT_CATEGORY_LABELS = {
  contract: "\u5408\u540C",
  scheme: "\u6280\u672F\u65B9\u6848",
  drawing3d: "\u4E09\u7EF4\u56FE\u7EB8",
  cad: "CAD \u5207\u5272\u6587\u4EF6",
  excel: "\u62C6\u89E3\u6E05\u5355",
  photo: "\u7167\u7247",
  other: "\u5176\u5B83"
};
var ATTACHMENT_CATEGORY_DIRS = {
  contract: "01_\u5408\u540C\u4E0E\u6280\u672F\u65B9\u6848",
  scheme: "01_\u5408\u540C\u4E0E\u6280\u672F\u65B9\u6848",
  drawing3d: "02_\u4E09\u7EF4\u56FE\u7EB8",
  cad: "04_CAD\u5207\u5272\u6587\u4EF6",
  excel: "03_\u62C6\u89E3\u6E05\u5355",
  photo: "06_\u7EC4\u88C5\u8BB0\u5F55",
  other: ARCHIVE_DIR
};
var PROJECT_STATUSES = [
  "\u8BBE\u8BA1\u4E2D",
  "\u5207\u5272\u4E2D",
  "\u7EC4\u88C5\u4E2D",
  "\u5DF2\u4EA4\u4ED8",
  "\u5DF2\u6682\u505C"
];
function isProjectStatus(value) {
  return PROJECT_STATUSES.some((item) => item === value);
}
var PROJECT_CODE_PATTERN = /^[A-Za-z0-9\u4e00-\u9fa5-]+$/;
var PROJECT_CODE_MAX_LENGTH = 40;
var DEFAULT_LIBRARY_ROOT = "G:\\lc";
var LIBRARY_SKIP_DIR_NAMES = [
  "OldVersions",
  "node_modules",
  ".git",
  ".svn",
  ".dsh",
  ".idea",
  "$RECYCLE.BIN",
  "System Volume Information"
];
var LIBRARY_SKIP_REL_PATHS = [
  "DB",
  "ps",
  "AI\u4EA7\u51FA\\\u51B7\u5374\u5854\u6280\u672F\u5E73\u53F0",
  "AI\u4EA7\u51FA\\\u8D44\u6599\u7D22\u5F15",
  "AI\u4EA7\u51FA\\\u751F\u6D3B\u89C4\u5212",
  "AI\u4EA7\u51FA\\\u4EBA\u751F\u89C4\u5212",
  "AI\u4EA7\u51FA\\\u9910\u996E\u53F0\u8D26",
  "AI\u4EA7\u51FA\\_deps",
  "AI\u4EA7\u51FA\\_deps.bak-20261202",
  "AI\u4EA7\u51FA\\_tmp_piptest"
];
var LIBRARY_SKIP_FILE_SUFFIXES = [
  ".lck",
  ".dwl",
  ".dwl2",
  ".pak",
  ".thumb",
  ".db-wal",
  ".db-shm",
  ".tmp",
  ".log"
];
var LIBRARY_SKIP_FILE_NAMES = ["desktop.ini", "thumbs.db"];
var LIBRARY_MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
var LIBRARY_CATEGORIES = ["closed", "open", "other"];
function isLibraryCategory(value) {
  return LIBRARY_CATEGORIES.some((item) => item === value);
}
var CLOSED_KEYWORDS = ["\u95ED\u5F0F", "\u95ED\u5854", "\u95ED\u8DEF", "\u95ED\u5F0F\u5854", "\u95ED\u5408\u5F0F"];
var OPEN_KEYWORDS = ["\u5F00\u5F0F", "\u5F00\u5854", "\u5F00\u655E\u5F0F", "\u5F00\u5F0F\u5854"];
function guessLibraryCategory(relativePath) {
  const text = relativePath.toLowerCase();
  if (CLOSED_KEYWORDS.some((keyword) => text.includes(keyword))) return "closed";
  if (OPEN_KEYWORDS.some((keyword) => text.includes(keyword))) return "open";
  return "other";
}
var FILE_KINDS = [
  "inventor",
  "cad",
  "sheet",
  "doc",
  "pdf",
  "image",
  "model3d",
  "archive",
  "other"
];
var FILE_KIND_BY_EXT = {
  ipt: "inventor",
  iam: "inventor",
  idw: "inventor",
  ipn: "inventor",
  ipj: "inventor",
  ide: "inventor",
  dwg: "cad",
  dxf: "cad",
  dwt: "cad",
  dgn: "cad",
  xlsx: "sheet",
  xls: "sheet",
  xlsm: "sheet",
  csv: "sheet",
  et: "sheet",
  doc: "doc",
  docx: "doc",
  wps: "doc",
  rtf: "doc",
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  bmp: "image",
  gif: "image",
  tif: "image",
  tiff: "image",
  webp: "image",
  stp: "model3d",
  step: "model3d",
  igs: "model3d",
  iges: "model3d",
  x_t: "model3d",
  sldprt: "model3d",
  sldasm: "model3d",
  "3dm": "model3d",
  obj: "model3d",
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  gz: "archive"
};
function classifyFileKind(ext) {
  if (!ext) return "other";
  return FILE_KIND_BY_EXT[ext.toLowerCase().replace(".", "")] ?? "other";
}
function isFileKind(value) {
  return FILE_KINDS.some((item) => item === value);
}
function searchKeywordVariants(keyword) {
  const base = keyword.trim();
  if (!base) return [];
  const variants = /* @__PURE__ */ new Set([base]);
  const matched = /^(\d+(?:\.\d+)?)\s*[Tt]$/.exec(base);
  if (matched) {
    const number = matched[1];
    variants.add(`${number}T`);
    variants.add(`${number}\u5428`);
    variants.add(`${number}-T`);
    variants.add(`${number}_T`);
    variants.add(`${number}T-`);
  }
  return [...variants];
}

// cooling-platform/src/main/repo/settingsRepo.ts
function getSetting(key) {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? row.value : null;
}
function setSetting(key, value) {
  getDb().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
function getAllSettings() {
  const rows = getDb().prepare("SELECT key, value FROM settings").all();
  const result = {};
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

// cooling-platform/src/main/services/settingsService.ts
var KEY_ROOT_DIR = "rootDir";
var KEY_BACKUP_KEEP = "backupKeep";
var KEY_LIBRARY_ROOT = "libraryRoot";
function parseBackupKeep(stored) {
  const value = Number.parseInt(stored ?? "", 10);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_BACKUP_KEEP;
}
function getSettings() {
  const stored = getAllSettings();
  const storedRootDir = stored[KEY_ROOT_DIR]?.trim();
  const rootDir = storedRootDir && storedRootDir.length > 0 ? storedRootDir : DEFAULT_ROOT_DIR;
  const storedLibraryRoot = stored[KEY_LIBRARY_ROOT]?.trim();
  const libraryRoot = storedLibraryRoot && storedLibraryRoot.length > 0 ? storedLibraryRoot : DEFAULT_LIBRARY_ROOT;
  return { rootDir, libraryRoot, backupKeep: parseBackupKeep(stored[KEY_BACKUP_KEEP]) };
}
async function isDirUsable(dir) {
  if (!import_path5.default.isAbsolute(dir)) return false;
  const probe = import_path5.default.join(dir, `.cp-write-test-${process.pid}-${Date.now()}`);
  try {
    await (0, import_promises4.mkdir)(dir, { recursive: true });
    await (0, import_promises4.writeFile)(probe, "ok", "utf8");
    return true;
  } catch {
    return false;
  } finally {
    await (0, import_promises4.rm)(probe, { force: true }).catch(() => void 0);
  }
}
async function updateSettings(patch) {
  if (patch.rootDir !== void 0) {
    const rootDir = patch.rootDir.trim();
    if (!rootDir) throw new AppError("\u8D44\u6599\u6839\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A");
    if (!import_path5.default.isAbsolute(rootDir)) throw new AppError("\u8D44\u6599\u6839\u76EE\u5F55\u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4F8B\u5982 D:\\\u51B7\u5374\u5854\u8D44\u6599");
    const usable = await isDirUsable(rootDir);
    if (!usable) throw new AppError("\u8BE5\u76EE\u5F55\u4E0D\u53EF\u521B\u5EFA\u6216\u4E0D\u53EF\u5199\uFF0C\u8BF7\u6362\u4E00\u4E2A\u76EE\u5F55\uFF08\u4F8B\u5982 D \u76D8\u6216\u201C\u6587\u6863\u201D\u76EE\u5F55\u4E0B\uFF09");
    setSetting(KEY_ROOT_DIR, rootDir);
  }
  if (patch.backupKeep !== void 0) {
    if (!Number.isInteger(patch.backupKeep) || patch.backupKeep < 1 || patch.backupKeep > 365) {
      throw new AppError("\u5907\u4EFD\u4FDD\u7559\u4EFD\u6570\u9700\u4E3A 1 \u5230 365 \u4E4B\u95F4\u7684\u6574\u6570");
    }
    setSetting(KEY_BACKUP_KEEP, String(patch.backupKeep));
  }
  if (patch.libraryRoot !== void 0) {
    const libraryRoot = patch.libraryRoot.trim();
    if (!libraryRoot) throw new AppError("\u8D44\u6599\u5E93\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A");
    if (!import_path5.default.isAbsolute(libraryRoot)) throw new AppError("\u8D44\u6599\u5E93\u76EE\u5F55\u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4F8B\u5982 G:\\lc");
    if (!(0, import_fs.existsSync)(libraryRoot)) throw new AppError("\u8BE5\u76EE\u5F55\u4E0D\u5B58\u5728\uFF0C\u8BF7\u9009\u62E9\u4E00\u4E2A\u5DF2\u5B58\u5728\u7684\u6587\u4EF6\u5939");
    setSetting(KEY_LIBRARY_ROOT, libraryRoot);
  }
  return getSettings();
}
async function getWritableRootDir() {
  const configured = getSettings().rootDir;
  if (await isDirUsable(configured)) return configured;
  if (configured !== DEFAULT_ROOT_DIR) {
    throw new AppError(`\u8D44\u6599\u6839\u76EE\u5F55 ${configured} \u5F53\u524D\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5230\u201C\u8BBE\u7F6E\u201D\u91CC\u91CD\u65B0\u9009\u62E9`);
  }
  const fallback = import_path5.default.join(import_electron3.app.getPath("documents"), "\u51B7\u5374\u5854\u8D44\u6599");
  if (await isDirUsable(fallback)) {
    setSetting(KEY_ROOT_DIR, fallback);
    logger.info(`\u672A\u68C0\u6D4B\u5230\u9ED8\u8BA4\u8D44\u6599\u76D8\uFF0C\u5DF2\u5C06\u6839\u76EE\u5F55\u56DE\u9000\u5230\uFF1A${fallback}`);
    return fallback;
  }
  throw new AppError("\u627E\u4E0D\u5230\u53EF\u5199\u7684\u8D44\u6599\u6839\u76EE\u5F55\uFF0C\u8BF7\u5230\u201C\u8BBE\u7F6E\u201D\u91CC\u9009\u62E9\u4E00\u4E2A\u53EF\u5199\u7684\u6587\u4EF6\u5939");
}

// cooling-platform/src/main/services/backupService.ts
var BACKUP_PATTERN = /^app-\d{8}-\d{6}\.db$/;
function pad(value) {
  return `${value}`.padStart(2, "0");
}
function stampOf(date) {
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${datePart}-${timePart}`;
}
async function backupNow() {
  const dir = getBackupDir();
  await (0, import_promises5.mkdir)(dir, { recursive: true });
  const file = import_path6.default.join(dir, `app-${stampOf(/* @__PURE__ */ new Date())}.db`);
  await (0, import_promises5.rm)(file, { force: true });
  try {
    getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  } catch (error) {
    logger.error("\u6570\u636E\u5E93\u5907\u4EFD\u5931\u8D25", error);
    throw new AppError("\u6570\u636E\u5E93\u5907\u4EFD\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u78C1\u76D8\u7A7A\u95F4\u540E\u91CD\u8BD5");
  }
  const info = await (0, import_promises5.stat)(file);
  await pruneBackups(getSettings().backupKeep);
  logger.info(`\u6570\u636E\u5E93\u5907\u4EFD\u5B8C\u6210\uFF1A${file}`);
  return { file, sizeBytes: info.size, createdAt: info.mtime.toISOString() };
}
async function listBackups() {
  const dir = getBackupDir();
  let entries;
  try {
    entries = await (0, import_promises5.readdir)(dir);
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    if (!BACKUP_PATTERN.test(entry)) continue;
    const fullPath = import_path6.default.join(dir, entry);
    try {
      const info = await (0, import_promises5.stat)(fullPath);
      result.push({ file: fullPath, sizeBytes: info.size, createdAt: info.mtime.toISOString() });
    } catch {
      continue;
    }
  }
  result.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return result;
}
async function pruneBackups(keep) {
  const backups = await listBackups();
  const overflow = backups.slice(keep);
  for (const item of overflow) {
    try {
      await (0, import_promises5.rm)(item.file, { force: true });
      logger.info(`\u6E05\u7406\u8FC7\u671F\u5907\u4EFD\uFF1A${item.file}`);
    } catch (error) {
      logger.warn(`\u6E05\u7406\u8FC7\u671F\u5907\u4EFD\u5931\u8D25\uFF1A${item.file}`, error);
    }
  }
}

// cooling-platform/src/main/services/dirService.ts
var import_promises6 = require("fs/promises");
var import_path7 = __toESM(require("path"));
function assertSafeSegment(value, label) {
  if (!value) throw new AppError(`${label}\u4E0D\u80FD\u4E3A\u7A7A`);
  if (value.length > PROJECT_CODE_MAX_LENGTH)
    throw new AppError(`${label}\u957F\u5EA6\u4E0D\u80FD\u8D85\u8FC7 ${PROJECT_CODE_MAX_LENGTH} \u4E2A\u5B57\u7B26`);
  if (!PROJECT_CODE_PATTERN.test(value)) throw new AppError(`${label}\u53EA\u80FD\u5305\u542B\u4E2D\u6587\u3001\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u77ED\u6A2A\u7EBF`);
}
function isInside(rootDir, target) {
  const rootAbs = import_path7.default.resolve(rootDir);
  const targetAbs = import_path7.default.resolve(target);
  if (rootAbs === targetAbs) return true;
  const relative = import_path7.default.relative(rootAbs, targetAbs);
  return relative.length > 0 && !relative.startsWith("..") && !import_path7.default.isAbsolute(relative);
}
function resolveProjectDir(rootDir, code) {
  assertSafeSegment(code, "\u9879\u76EE\u7F16\u53F7");
  const projectDir = import_path7.default.resolve(rootDir, code);
  if (!isInside(rootDir, projectDir)) throw new AppError("\u9879\u76EE\u76EE\u5F55\u8D85\u51FA\u8D44\u6599\u6839\u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62");
  return projectDir;
}
async function ensureProjectDirs(rootDir, code) {
  const projectDir = resolveProjectDir(rootDir, code);
  try {
    await (0, import_promises6.mkdir)(projectDir, { recursive: true });
    for (const subDir of PROJECT_SUB_DIRS) {
      await (0, import_promises6.mkdir)(import_path7.default.join(projectDir, subDir), { recursive: true });
    }
  } catch (error) {
    const errCode = error.code;
    if (errCode === "ENOENT") {
      throw new AppError("\u8D44\u6599\u6839\u76EE\u5F55\u6240\u5728\u78C1\u76D8\u4E0D\u5B58\u5728\u6216\u4E0D\u53EF\u5199\uFF0C\u8BF7\u5230\u201C\u8BBE\u7F6E\u201D\u91CC\u4FEE\u6539\u8D44\u6599\u6839\u76EE\u5F55");
    }
    throw new AppError(`\u521B\u5EFA\u9879\u76EE\u76EE\u5F55\u5931\u8D25\uFF1A${error instanceof Error ? error.message : "\u672A\u77E5\u9519\u8BEF"}`);
  }
  return projectDir;
}

// cooling-platform/src/main/ipc/appIpc.ts
var emptySchema = external_exports.undefined();
function registerAppIpc() {
  handle(CHANNELS.app.info, emptySchema, () => {
    return {
      version: import_electron4.app.getVersion(),
      dbPath: getDbPath(),
      dataDir: getDataDir(),
      backupDir: getBackupDir(),
      rootDir: getSettings().rootDir
    };
  });
  handle(CHANNELS.app.backupNow, emptySchema, () => backupNow());
  handle(CHANNELS.app.backupList, emptySchema, () => listBackups());
  handle(CHANNELS.app.openPath, external_exports.string().trim().min(1, "\u8DEF\u5F84\u4E0D\u80FD\u4E3A\u7A7A"), async (absPath) => {
    const target = import_path8.default.resolve(absPath);
    const allowedRoots = [getDataDir(), getBackupDir(), getSettings().rootDir, getSettings().libraryRoot];
    const allowed = allowedRoots.some((root) => isInside(root, target));
    if (!allowed) throw new AppError("\u53EA\u5141\u8BB8\u6253\u5F00\u5E73\u53F0\u6570\u636E\u76EE\u5F55\u6216\u9879\u76EE\u8D44\u6599\u76EE\u5F55");
    try {
      await (0, import_promises7.stat)(target);
    } catch {
      throw new AppError("\u8DEF\u5F84\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BBF\u95EE");
    }
    const failure = await import_electron4.shell.openPath(target);
    if (failure.length > 0) throw new AppError(`\u6253\u5F00\u5931\u8D25\uFF1A${failure}`);
  });
}

// cooling-platform/src/main/services/attachmentService.ts
var import_crypto = require("crypto");
var import_fs2 = require("fs");
var import_promises8 = require("fs/promises");
var import_path9 = __toESM(require("path"));
var import_electron5 = require("electron");

// cooling-platform/src/main/repo/attachmentRepo.ts
var SELECT_COLUMNS = "id, project_id, category, file_name, rel_path, ext, size_bytes, sha256, rev, created_at, deleted_at, archived_path";
function mapRow(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    category: row.category,
    fileName: row.file_name,
    relPath: row.rel_path,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    rev: row.rev,
    createdAt: row.created_at,
    archivedAt: row.deleted_at,
    archivedPath: row.archived_path
  };
}
function listByProject(projectId, category) {
  const db = getDb();
  if (category) {
    const rows2 = db.prepare(
      `SELECT ${SELECT_COLUMNS} FROM attachments
         WHERE project_id = ? AND deleted_at IS NULL AND category = ?
         ORDER BY created_at DESC`
    ).all(projectId, category);
    return rows2.map(mapRow);
  }
  const rows = db.prepare(
    `SELECT ${SELECT_COLUMNS} FROM attachments
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
  ).all(projectId);
  return rows.map(mapRow);
}
function findById(id) {
  const row = getDb().prepare(`SELECT ${SELECT_COLUMNS} FROM attachments WHERE id = ?`).get(id);
  return row ? mapRow(row) : null;
}
function insertAttachment(record) {
  getDb().prepare(
    `INSERT INTO attachments
         (id, project_id, category, file_name, rel_path, ext, size_bytes, sha256, rev, created_at, deleted_at, archived_path)
       VALUES
         (@id, @projectId, @category, @fileName, @relPath, @ext, @sizeBytes, @sha256, @rev, @createdAt, @archivedAt, @archivedPath)`
  ).run({
    id: record.id,
    projectId: record.projectId,
    category: record.category,
    fileName: record.fileName,
    relPath: record.relPath,
    ext: record.ext,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    rev: record.rev,
    createdAt: record.createdAt,
    archivedAt: record.archivedAt,
    archivedPath: record.archivedPath
  });
}
function markArchived(id, archivedPath, archivedAt) {
  getDb().prepare("UPDATE attachments SET deleted_at = @archivedAt, archived_path = @archivedPath WHERE id = @id AND deleted_at IS NULL").run({ id, archivedPath, archivedAt });
}
function updateRev(id, rev) {
  getDb().prepare("UPDATE attachments SET rev = @rev WHERE id = @id AND deleted_at IS NULL").run({ id, rev });
}
function existsByRelPath(projectId, relPath) {
  const row = getDb().prepare("SELECT 1 FROM attachments WHERE project_id = ? AND rel_path = ? LIMIT 1").get(projectId, relPath);
  return row !== void 0;
}

// cooling-platform/src/main/repo/projectRepo.ts
var SELECT_COLUMNS2 = "id, code, name, customer, contract_no, tower_type, status, root_dir, remark, deleted_at, created_at, updated_at";
var PATCH_COLUMNS = {
  name: "name",
  customer: "customer",
  contractNo: "contract_no",
  towerType: "tower_type",
  status: "status",
  remark: "remark"
};
function toStatus(value) {
  return isProjectStatus(value) ? value : "\u8BBE\u8BA1\u4E2D";
}
function mapRow2(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    customer: row.customer,
    contractNo: row.contract_no,
    towerType: row.tower_type,
    status: toStatus(row.status),
    rootDir: row.root_dir,
    remark: row.remark,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function listProjects(query) {
  const db = getDb();
  const conditions = ["deleted_at IS NULL"];
  const params = {};
  if (query.status) {
    conditions.push("status = @status");
    params.status = query.status;
  }
  const keyword = query.keyword?.trim();
  if (keyword) {
    conditions.push("(code LIKE @keyword OR name LIKE @keyword OR IFNULL(customer, '') LIKE @keyword)");
    params.keyword = `%${keyword}%`;
  }
  const sql = `SELECT ${SELECT_COLUMNS2} FROM projects WHERE ${conditions.join(" AND ")} ORDER BY updated_at DESC`;
  const rows = db.prepare(sql).all(params);
  return rows.map(mapRow2);
}
function findById2(id) {
  const row = getDb().prepare(`SELECT ${SELECT_COLUMNS2} FROM projects WHERE id = ? AND deleted_at IS NULL`).get(id);
  return row ? mapRow2(row) : null;
}
function existsByCode(code) {
  const row = getDb().prepare("SELECT 1 FROM projects WHERE code = ? LIMIT 1").get(code);
  return row !== void 0;
}
function insertProject(project) {
  getDb().prepare(
    `INSERT INTO projects (id, code, name, customer, contract_no, tower_type, status, root_dir, remark, deleted_at, created_at, updated_at)
       VALUES (@id, @code, @name, @customer, @contractNo, @towerType, @status, @rootDir, @remark, @deletedAt, @createdAt, @updatedAt)`
  ).run({
    id: project.id,
    code: project.code,
    name: project.name,
    customer: project.customer,
    contractNo: project.contractNo,
    towerType: project.towerType,
    status: project.status,
    rootDir: project.rootDir,
    remark: project.remark,
    deletedAt: project.deletedAt,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt
  });
}
function applyPatch(id, patch, updatedAt) {
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  const assignments = [];
  const params = { id, updatedAt };
  for (const key of keys) {
    const value = patch[key];
    if (value === void 0) continue;
    assignments.push(`${PATCH_COLUMNS[key]} = @${key}`);
    params[key] = value;
  }
  if (assignments.length === 0) return;
  const sql = `UPDATE projects SET ${assignments.join(", ")}, updated_at = @updatedAt WHERE id = @id AND deleted_at IS NULL`;
  getDb().prepare(sql).run(params);
}
function softDelete(id, deletedAt) {
  getDb().prepare("UPDATE projects SET deleted_at = @deletedAt, updated_at = @deletedAt WHERE id = @id AND deleted_at IS NULL").run({ id, deletedAt });
}

// cooling-platform/src/main/services/attachmentService.ts
function resolveProject(projectId) {
  const project = findById2(projectId);
  if (!project) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  if (!project.rootDir) throw new AppError("\u8BE5\u9879\u76EE\u8FD8\u6CA1\u6709\u8D44\u6599\u76EE\u5F55\uFF0C\u8BF7\u5148\u5728\u9879\u76EE\u53F0\u8D26\u91CC\u91CD\u65B0\u4FDD\u5B58\u4E00\u6B21");
  return project;
}
function requireProjectRoot(project) {
  if (!project.rootDir) throw new AppError("\u8BE5\u9879\u76EE\u8FD8\u6CA1\u6709\u8D44\u6599\u76EE\u5F55");
  return import_path9.default.resolve(project.rootDir);
}
function toRelPath(projectDir, absPath) {
  return import_path9.default.relative(projectDir, absPath).split(import_path9.default.sep).join("/");
}
function toAbsPath(projectDir, relPath) {
  return import_path9.default.resolve(projectDir, relPath);
}
function toAttachment(record, projectDir) {
  return {
    id: record.id,
    projectId: record.projectId,
    category: record.category,
    fileName: record.fileName,
    relPath: record.relPath,
    absPath: toAbsPath(projectDir, record.relPath),
    ext: record.ext,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    rev: record.rev,
    createdAt: record.createdAt,
    archivedAt: record.archivedAt
  };
}
async function hashFile(absPath) {
  const hash = (0, import_crypto.createHash)("sha256");
  const stream = (0, import_fs2.createReadStream)(absPath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}
var UNSAFE_NAME_CHARS = /[<>:"|?*\u0000-\u001f]/g;
function withSequence(baseName, ext, index) {
  return index <= 1 ? `${baseName}${ext}` : `${baseName}(${index})${ext}`;
}
async function pickFreeName(dirAbs, fileName, projectId, projectDir) {
  const ext = import_path9.default.extname(fileName);
  const baseName = import_path9.default.basename(fileName, ext).replace(UNSAFE_NAME_CHARS, "-").slice(0, 120).trim() || "\u9644\u4EF6";
  for (let index = 1; index <= 999; index += 1) {
    const candidate = withSequence(baseName, ext, index);
    const candidateRel = toRelPath(projectDir, import_path9.default.join(dirAbs, candidate));
    if (!existsByRelPath(projectId, candidateRel)) return candidate;
  }
  throw new AppError(`\u540C\u540D\u6587\u4EF6\u8FC7\u591A\uFF0C\u8BF7\u5148\u6574\u7406\u76EE\u5F55\uFF1A${fileName}`);
}
async function ensureCategoryDir(projectDir, category) {
  const subDir = ATTACHMENT_CATEGORY_DIRS[category];
  const dirAbs = import_path9.default.join(projectDir, subDir);
  if (!isInside(projectDir, dirAbs)) throw new AppError("\u76EE\u6807\u76EE\u5F55\u8D85\u51FA\u9879\u76EE\u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62");
  try {
    await (0, import_promises8.mkdir)(dirAbs, { recursive: true });
  } catch {
    throw new AppError(`\u65E0\u6CD5\u5728\u9879\u76EE\u76EE\u5F55\u4E0B\u521B\u5EFA\u300C${subDir}\u300D\uFF0C\u8BF7\u68C0\u67E5\u78C1\u76D8\u6216\u6743\u9650`);
  }
  return dirAbs;
}
async function importOneFile(projectId, projectDir, category, sourcePath) {
  const absSource = import_path9.default.resolve(sourcePath);
  const sourceStat = await (0, import_promises8.stat)(absSource).catch(() => {
    throw new AppError(`\u6E90\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BFB\u53D6\uFF1A${import_path9.default.basename(sourcePath)}`);
  });
  if (!sourceStat.isFile()) throw new AppError(`\u53EA\u80FD\u6DFB\u52A0\u6587\u4EF6\uFF1A${import_path9.default.basename(sourcePath)}`);
  const fileName = import_path9.default.basename(absSource);
  const dirAbs = await ensureCategoryDir(projectDir, category);
  const freeName = await pickFreeName(dirAbs, fileName, projectId, projectDir);
  const targetAbs = import_path9.default.join(dirAbs, freeName);
  if (!isInside(projectDir, targetAbs)) throw new AppError("\u76EE\u6807\u8DEF\u5F84\u8D85\u51FA\u9879\u76EE\u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62");
  try {
    await (0, import_promises8.copyFile)(absSource, targetAbs);
  } catch {
    throw new AppError(`\u590D\u5236\u6587\u4EF6\u5931\u8D25\uFF1A${freeName}\uFF08\u76EE\u6807\u78C1\u76D8\u53EF\u80FD\u5DF2\u6EE1\u6216\u65E0\u6743\u9650\uFF09`);
  }
  const targetStat = await (0, import_promises8.stat)(targetAbs);
  const sha256 = await hashFile(targetAbs);
  const record = {
    id: (0, import_crypto.randomUUID)(),
    projectId,
    category,
    fileName: freeName,
    relPath: toRelPath(projectDir, targetAbs),
    ext: import_path9.default.extname(freeName).replace(".", "").toLowerCase() || null,
    sizeBytes: targetStat.size,
    sha256,
    rev: null,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    archivedAt: null,
    archivedPath: null
  };
  try {
    insertAttachment(record);
  } catch (error) {
    await (0, import_promises8.rm)(targetAbs, { force: true });
    throw new AppError(`\u4FDD\u5B58\u9644\u4EF6\u8BB0\u5F55\u5931\u8D25\uFF1A${error instanceof Error ? error.message : "\u672A\u77E5\u9519\u8BEF"}`);
  }
  logger.info(`\u9644\u4EF6\u5165\u5E93 ${category} / ${freeName}\uFF08${targetStat.size} \u5B57\u8282\uFF09`);
  return toAttachment(record, projectDir);
}
async function listAttachments(projectId, category) {
  const project = resolveProject(projectId);
  const projectDir = requireProjectRoot(project);
  return listByProject(projectId, category).map((record) => toAttachment(record, projectDir));
}
async function addAttachments(projectId, category) {
  const project = resolveProject(projectId);
  const options = {
    title: `\u9009\u62E9\u8981\u6DFB\u52A0\u7684${ATTACHMENT_CATEGORY_LABELS[category]}\u6587\u4EF6`,
    properties: ["openFile", "multiSelections"]
  };
  const parent = import_electron5.BrowserWindow.getFocusedWindow();
  const picked = parent ? await import_electron5.dialog.showOpenDialog(parent, options) : await import_electron5.dialog.showOpenDialog(options);
  if (picked.canceled || picked.filePaths.length === 0) return [];
  return addFilesFromPaths(project.id, category, picked.filePaths);
}
async function addFilesFromPaths(projectId, category, sourcePaths) {
  const project = resolveProject(projectId);
  const projectDir = requireProjectRoot(project);
  const added = [];
  for (const sourcePath of sourcePaths) {
    added.push(await importOneFile(project.id, projectDir, category, sourcePath));
  }
  return added;
}
async function archiveAttachment(id) {
  const record = findById(id);
  if (!record) throw new AppError("\u9644\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728");
  if (record.archivedAt) throw new AppError("\u8BE5\u9644\u4EF6\u5DF2\u7ECF\u5F52\u6863\u8FC7\u4E86");
  const project = resolveProject(record.projectId);
  const projectDir = requireProjectRoot(project);
  const sourceAbs = toAbsPath(projectDir, record.relPath);
  const archiveDir = import_path9.default.join(projectDir, ARCHIVE_DIR);
  await (0, import_promises8.mkdir)(archiveDir, { recursive: true });
  const stamp = /* @__PURE__ */ new Date();
  const pad2 = (value) => `${value}`.padStart(2, "0");
  const stampText = `${stamp.getFullYear()}${pad2(stamp.getMonth() + 1)}${pad2(stamp.getDate())}-${pad2(stamp.getHours())}${pad2(
    stamp.getMinutes()
  )}${pad2(stamp.getSeconds())}`;
  const ext = import_path9.default.extname(record.fileName);
  const baseName = import_path9.default.basename(record.fileName, ext);
  const archivedName = `${baseName}_${stampText}${ext}`;
  const archivedAbs = import_path9.default.join(archiveDir, archivedName);
  if (!isInside(projectDir, archivedAbs)) throw new AppError("\u5F52\u6863\u8DEF\u5F84\u8D85\u51FA\u9879\u76EE\u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62");
  try {
    await (0, import_promises8.rename)(sourceAbs, archivedAbs);
  } catch {
    try {
      await (0, import_promises8.copyFile)(sourceAbs, archivedAbs);
      await (0, import_promises8.rm)(sourceAbs, { force: true });
    } catch {
      throw new AppError("\u5F52\u6863\u5931\u8D25\uFF1A\u6587\u4EF6\u53EF\u80FD\u6B63\u88AB\u5176\u5B83\u7A0B\u5E8F\u5360\u7528");
    }
  }
  const archivedAt = (/* @__PURE__ */ new Date()).toISOString();
  const archivedRel = toRelPath(projectDir, archivedAbs);
  markArchived(record.id, archivedRel, archivedAt);
  logger.info(`\u9644\u4EF6\u5F52\u6863 ${record.fileName} -> ${archivedRel}`);
  const updated = findById(record.id);
  if (!updated) throw new AppError("\u9644\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728");
  return toAttachment(updated, projectDir);
}
async function revealAttachment(id) {
  const record = findById(id);
  if (!record) throw new AppError("\u9644\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728");
  const project = resolveProject(record.projectId);
  const projectDir = requireProjectRoot(project);
  const target = record.archivedAt && record.archivedPath ? toAbsPath(projectDir, record.archivedPath) : toAbsPath(projectDir, record.relPath);
  if (!isInside(projectDir, target)) throw new AppError("\u8DEF\u5F84\u8D85\u51FA\u9879\u76EE\u76EE\u5F55\uFF0C\u5DF2\u963B\u6B62");
  const exists = await (0, import_promises8.stat)(target).then(() => true).catch(() => false);
  if (!exists) throw new AppError("\u6587\u4EF6\u5DF2\u88AB\u79FB\u52A8\u6216\u5220\u9664\uFF0C\u53EF\u5728 99_\u5F52\u6863 \u91CC\u627E\u627E");
  import_electron5.shell.showItemInFolder(target);
}
async function setAttachmentRev(id, rev) {
  const record = findById(id);
  if (!record) throw new AppError("\u9644\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728");
  const trimmed = rev?.trim() ?? "";
  updateRev(id, trimmed.length > 0 ? trimmed : null);
  const updated = findById(id);
  if (!updated) throw new AppError("\u9644\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728");
  const project = resolveProject(record.projectId);
  return toAttachment(updated, requireProjectRoot(project));
}

// cooling-platform/src/main/ipc/attachmentIpc.ts
var categorySchema = external_exports.enum(["contract", "scheme", "drawing3d", "cad", "excel", "photo", "other"]);
var listSchema = external_exports.object({
  projectId: external_exports.string().min(1, "\u7F3A\u5C11\u9879\u76EE ID"),
  category: categorySchema.optional()
});
var addSchema = external_exports.object({
  projectId: external_exports.string().min(1, "\u7F3A\u5C11\u9879\u76EE ID"),
  category: categorySchema
});
var revSchema = external_exports.object({
  id: external_exports.string().min(1, "\u7F3A\u5C11\u9644\u4EF6 ID"),
  rev: external_exports.string().max(30, "\u7248\u672C\u53F7\u4E0D\u80FD\u8D85\u8FC7 30 \u4E2A\u5B57\u7B26").nullable()
});
var idSchema = external_exports.string().min(1, "\u7F3A\u5C11\u9644\u4EF6 ID");
function registerAttachmentIpc() {
  handle(
    CHANNELS.attachment.list,
    listSchema,
    (input) => listAttachments(input.projectId, input.category)
  );
  handle(
    CHANNELS.attachment.add,
    addSchema,
    (input) => addAttachments(input.projectId, input.category)
  );
  handle(CHANNELS.attachment.remove, idSchema, (id) => archiveAttachment(id));
  handle(CHANNELS.attachment.reveal, idSchema, (id) => revealAttachment(id));
  handle(CHANNELS.attachment.setRev, revSchema, (input) => setAttachmentRev(input.id, input.rev));
}

// cooling-platform/src/main/services/drawingService.ts
var import_crypto2 = require("crypto");

// cooling-platform/src/main/repo/drawingRepo.ts
var SELECT_COLUMNS3 = "id, project_id, drawing_no, name, rev, file_path, created_at";
var PATCH_COLUMNS2 = {
  name: "name",
  rev: "rev",
  filePath: "file_path"
};
function mapRow3(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    drawingNo: row.drawing_no,
    name: row.name,
    rev: row.rev,
    filePath: row.file_path,
    createdAt: row.created_at
  };
}
function listByProject2(projectId) {
  const rows = getDb().prepare(`SELECT ${SELECT_COLUMNS3} FROM drawings WHERE project_id = ? ORDER BY drawing_no ASC`).all(projectId);
  return rows.map(mapRow3);
}
function findById3(id) {
  const row = getDb().prepare(`SELECT ${SELECT_COLUMNS3} FROM drawings WHERE id = ?`).get(id);
  return row ? mapRow3(row) : null;
}
function existsByNo(projectId, drawingNo) {
  const row = getDb().prepare("SELECT 1 FROM drawings WHERE project_id = ? AND drawing_no = ? LIMIT 1").get(projectId, drawingNo);
  return row !== void 0;
}
function insertDrawing(id, input, createdAt) {
  getDb().prepare(
    `INSERT INTO drawings (id, project_id, drawing_no, name, rev, file_path, created_at)
       VALUES (@id, @projectId, @drawingNo, @name, @rev, @filePath, @createdAt)`
  ).run({
    id,
    projectId: input.projectId,
    drawingNo: input.drawingNo,
    name: input.name ?? null,
    rev: input.rev ?? null,
    filePath: input.filePath ?? null,
    createdAt
  });
}
function applyPatch2(id, patch) {
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  const assignments = [];
  const params = { id };
  for (const key of keys) {
    const value = patch[key];
    if (value === void 0) continue;
    assignments.push(`${PATCH_COLUMNS2[key]} = @${key}`);
    params[key] = value;
  }
  if (assignments.length === 0) return;
  getDb().prepare(`UPDATE drawings SET ${assignments.join(", ")} WHERE id = @id`).run(params);
}
function removeDrawing(id) {
  getDb().prepare("DELETE FROM drawings WHERE id = ?").run(id);
}

// cooling-platform/src/main/services/drawingService.ts
function normalizeText(value) {
  if (value === null || value === void 0) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
function assertProject(projectId) {
  const project = findById2(projectId);
  if (!project) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
}
function listDrawings(projectId) {
  assertProject(projectId);
  return listByProject2(projectId);
}
function createDrawing(input) {
  assertProject(input.projectId);
  const drawingNo = input.drawingNo.trim();
  if (!drawingNo) throw new AppError("\u56FE\u7EB8\u7F16\u53F7\u4E0D\u80FD\u4E3A\u7A7A");
  if (drawingNo.length > 60) throw new AppError("\u56FE\u7EB8\u7F16\u53F7\u4E0D\u80FD\u8D85\u8FC7 60 \u4E2A\u5B57\u7B26");
  if (existsByNo(input.projectId, drawingNo)) throw new AppError("\u8BE5\u56FE\u7EB8\u7F16\u53F7\u5DF2\u767B\u8BB0\u8FC7");
  const name = normalizeText(input.name);
  if (name && name.length > 80) throw new AppError("\u56FE\u7EB8\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 80 \u4E2A\u5B57\u7B26");
  const rev = normalizeText(input.rev);
  if (rev && rev.length > 30) throw new AppError("\u7248\u672C\u53F7\u4E0D\u80FD\u8D85\u8FC7 30 \u4E2A\u5B57\u7B26");
  const id = (0, import_crypto2.randomUUID)();
  insertDrawing(id, { ...input, drawingNo, name: name ?? void 0, rev: rev ?? void 0 }, (/* @__PURE__ */ new Date()).toISOString());
  const created = findById3(id);
  if (!created) throw new AppError("\u56FE\u7EB8\u767B\u8BB0\u5931\u8D25");
  logger.info(`\u767B\u8BB0\u56FE\u7EB8 ${created.drawingNo}\uFF08${created.projectId}\uFF09`);
  return created;
}
function updateDrawing(input) {
  const current = findById3(input.id);
  if (!current) throw new AppError("\u56FE\u7EB8\u8BB0\u5F55\u4E0D\u5B58\u5728");
  const patch = {};
  if (input.patch.name !== void 0) {
    const name = normalizeText(input.patch.name);
    if (name && name.length > 80) throw new AppError("\u56FE\u7EB8\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 80 \u4E2A\u5B57\u7B26");
    patch.name = name;
  }
  if (input.patch.rev !== void 0) {
    const rev = normalizeText(input.patch.rev);
    if (rev && rev.length > 30) throw new AppError("\u7248\u672C\u53F7\u4E0D\u80FD\u8D85\u8FC7 30 \u4E2A\u5B57\u7B26");
    patch.rev = rev;
  }
  if (input.patch.filePath !== void 0) patch.filePath = normalizeText(input.patch.filePath);
  applyPatch2(current.id, patch);
  const updated = findById3(current.id);
  if (!updated) throw new AppError("\u56FE\u7EB8\u8BB0\u5F55\u4E0D\u5B58\u5728");
  logger.info(`\u66F4\u65B0\u56FE\u7EB8 ${updated.drawingNo}`);
  return updated;
}
function removeDrawing2(id) {
  const current = findById3(id);
  if (!current) throw new AppError("\u56FE\u7EB8\u8BB0\u5F55\u4E0D\u5B58\u5728");
  removeDrawing(id);
  logger.info(`\u5220\u9664\u56FE\u7EB8\u767B\u8BB0 ${current.drawingNo}`);
}

// cooling-platform/src/main/ipc/drawingIpc.ts
var createSchema = external_exports.object({
  projectId: external_exports.string().min(1, "\u7F3A\u5C11\u9879\u76EE ID"),
  drawingNo: external_exports.string().trim().min(1, "\u56FE\u7EB8\u7F16\u53F7\u4E0D\u80FD\u4E3A\u7A7A").max(60, "\u56FE\u7EB8\u7F16\u53F7\u4E0D\u80FD\u8D85\u8FC7 60 \u4E2A\u5B57\u7B26"),
  name: external_exports.string().trim().max(80, "\u56FE\u7EB8\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 80 \u4E2A\u5B57\u7B26").optional(),
  rev: external_exports.string().trim().max(30, "\u7248\u672C\u53F7\u4E0D\u80FD\u8D85\u8FC7 30 \u4E2A\u5B57\u7B26").optional(),
  filePath: external_exports.string().trim().max(260).optional()
});
var updateSchema = external_exports.object({
  id: external_exports.string().min(1, "\u7F3A\u5C11\u56FE\u7EB8 ID"),
  patch: external_exports.object({
    name: external_exports.string().trim().max(80, "\u56FE\u7EB8\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 80 \u4E2A\u5B57\u7B26").nullable().optional(),
    rev: external_exports.string().trim().max(30, "\u7248\u672C\u53F7\u4E0D\u80FD\u8D85\u8FC7 30 \u4E2A\u5B57\u7B26").nullable().optional(),
    filePath: external_exports.string().trim().max(260).nullable().optional()
  })
});
function registerDrawingIpc() {
  handle(CHANNELS.drawing.list, external_exports.string().min(1, "\u7F3A\u5C11\u9879\u76EE ID"), (projectId) => listDrawings(projectId));
  handle(CHANNELS.drawing.create, createSchema, (input) => createDrawing(input));
  handle(CHANNELS.drawing.update, updateSchema, (input) => updateDrawing(input));
  handle(CHANNELS.drawing.remove, external_exports.string().min(1, "\u7F3A\u5C11\u56FE\u7EB8 ID"), (id) => removeDrawing2(id));
}

// cooling-platform/src/main/services/libraryService.ts
var import_fs3 = require("fs");
var import_path10 = __toESM(require("path"));
var import_electron6 = require("electron");

// cooling-platform/src/main/repo/libraryRepo.ts
function toCategory(value) {
  return isLibraryCategory(value) ? value : "other";
}
function mapFile(row) {
  return {
    path: row.path,
    dir: row.dir,
    name: row.name,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    modifiedAt: row.modified_at,
    category: toCategory(row.category),
    categorySource: row.category_source === "manual" ? "manual" : "auto"
  };
}
function clearIndex() {
  const db = getDb();
  db.exec("DELETE FROM library_files; DELETE FROM library_dirs;");
}
function loadManualCategories() {
  const rows = getDb().prepare("SELECT path, category FROM library_files WHERE category_source = 'manual'").all();
  const map = /* @__PURE__ */ new Map();
  for (const row of rows) map.set(row.path, toCategory(row.category));
  return map;
}
function insertFiles(files) {
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO library_files (path, dir, name, ext, size_bytes, modified_at, category, category_source, scanned_at)
     VALUES (@path, @dir, @name, @ext, @sizeBytes, @modifiedAt, @category, @categorySource, @scannedAt)`
  );
  const write2 = db.transaction((rows) => {
    for (const row of rows) insert.run({ ...row, scannedAt: (/* @__PURE__ */ new Date()).toISOString() });
  });
  write2(files);
}
function replaceDirs(dirs) {
  const db = getDb();
  const insert = db.prepare(
    `INSERT OR REPLACE INTO library_dirs (path, parent, name, direct_files, total_files, total_bytes)
     VALUES (@path, @parent, @name, @directFiles, @totalFiles, @totalBytes)`
  );
  const write2 = db.transaction((rows) => {
    for (const row of rows) insert.run(row);
  });
  write2(dirs);
}
function escapeLike(value) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
function buildWhere(query) {
  const conditions = [];
  const params = {};
  if (query.category) {
    conditions.push("category = @category");
    params.category = query.category;
  }
  if (query.ext) {
    conditions.push("ext = @ext");
    params.ext = query.ext.toLowerCase();
  }
  const exts = query.exts?.filter((item) => item.trim().length > 0);
  if (exts && exts.length > 0) {
    const placeholders = exts.map((_, index) => `@exts${index}`);
    conditions.push(`ext IN (${placeholders.join(", ")})`);
    exts.forEach((item, index) => {
      params[`exts${index}`] = item.toLowerCase();
    });
  }
  const dir = query.dir?.trim();
  if (dir) {
    conditions.push("(dir = @dir OR dir LIKE @dirPrefix ESCAPE '\\')");
    params.dir = dir;
    params.dirPrefix = `${escapeLike(dir)}\\\\%`;
  }
  const keyword = query.keyword?.trim();
  if (keyword) {
    conditions.push("(name LIKE @keyword ESCAPE '\\' OR dir LIKE @keyword ESCAPE '\\')");
    params.keyword = `%${escapeLike(keyword)}%`;
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "", params };
}
function listFiles(query) {
  const db = getDb();
  const pageSize = Math.min(Math.max(query.pageSize ?? 50, 10), 500);
  const page = Math.max(query.page ?? 1, 1);
  const offset = (page - 1) * pageSize;
  const { where, params } = buildWhere(query);
  const total = db.prepare(`SELECT COUNT(*) AS count FROM library_files ${where}`).get(params).count;
  const rows = db.prepare(
    `SELECT path, dir, name, ext, size_bytes, modified_at, category, category_source
       FROM library_files ${where}
       ORDER BY modified_at DESC, path ASC
       LIMIT @limit OFFSET @offset`
  ).all({ ...params, limit: pageSize, offset });
  return { items: rows.map(mapFile), total, page, pageSize };
}
function listChildDirs(parent) {
  const rows = getDb().prepare(
    `SELECT path, name, direct_files AS directFiles, total_files AS totalFiles, total_bytes AS totalBytes
       FROM library_dirs WHERE parent = @parent ORDER BY name`
  ).all({ parent });
  return rows;
}
function countByCategory() {
  const rows = getDb().prepare("SELECT category, COUNT(*) AS count FROM library_files GROUP BY category").all();
  const result = { closed: 0, open: 0, other: 0 };
  for (const row of rows) result[toCategory(row.category)] += row.count;
  return result;
}
function totals() {
  const row = getDb().prepare("SELECT COUNT(*) AS files, IFNULL(SUM(size_bytes), 0) AS bytes FROM library_files").get();
  return { totalFiles: row.files, totalBytes: row.bytes };
}
function setFileCategory(filePath, category) {
  getDb().prepare("UPDATE library_files SET category = @category, category_source = 'manual' WHERE path = @path").run({ path: filePath, category });
}
function setDirCategory(dirPath, category) {
  const result = getDb().prepare(
    "UPDATE library_files SET category = @category, category_source = 'manual' WHERE path LIKE @prefix ESCAPE '\\'"
  ).run({ category, prefix: `${escapeLike(dirPath)}\\\\%` });
  return result.changes;
}
function existsPath(filePath) {
  return getDb().prepare("SELECT 1 FROM library_files WHERE path = ? LIMIT 1").get(filePath) !== void 0;
}

// cooling-platform/src/main/services/libraryService.ts
var KEY_LAST_SCAN = "libraryLastScanAt";
var scanState = { scanning: false, scanned: 0, currentDir: "" };
function getLibraryRoot() {
  return getSettings().libraryRoot || DEFAULT_LIBRARY_ROOT;
}
function relativeOf(root, target) {
  return import_path10.default.relative(root, target);
}
function shouldSkipDir(root, dirPath, name) {
  if (LIBRARY_SKIP_DIR_NAMES.includes(name)) return true;
  const relative = relativeOf(root, dirPath).toLowerCase();
  return LIBRARY_SKIP_REL_PATHS.some((prefix) => relative === prefix.toLowerCase());
}
async function scanLibrary() {
  if (scanState.scanning) throw new AppError("\u7D22\u5F15\u6B63\u5728\u91CD\u5EFA\uFF0C\u8BF7\u7B49\u5B83\u8DD1\u5B8C");
  const root = getLibraryRoot();
  if (!(0, import_fs3.existsSync)(root)) throw new AppError(`\u8D44\u6599\u5E93\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\uFF1A${root}\uFF0C\u8BF7\u5230\u8BBE\u7F6E\u91CC\u4FEE\u6539`);
  scanState.scanning = true;
  scanState.scanned = 0;
  scanState.currentDir = root;
  const startedAt = Date.now();
  try {
    const manual = loadManualCategories();
    const files = [];
    const dirRows = /* @__PURE__ */ new Map();
    const stack = [root];
    dirRows.set(root, {
      path: root,
      parent: "",
      name: import_path10.default.basename(root),
      directFiles: 0,
      totalFiles: 0,
      totalBytes: 0
    });
    while (stack.length > 0) {
      const dir = stack.pop();
      if (!dir) continue;
      scanState.currentDir = dir;
      let entries;
      try {
        entries = (0, import_fs3.readdirSync)(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      const row = dirRows.get(dir) ?? {
        path: dir,
        parent: import_path10.default.dirname(dir),
        name: import_path10.default.basename(dir),
        directFiles: 0,
        totalFiles: 0,
        totalBytes: 0
      };
      for (const entry of entries) {
        const full = import_path10.default.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith(".")) continue;
          if (shouldSkipDir(root, full, entry.name)) continue;
          stack.push(full);
          if (!dirRows.has(full)) {
            dirRows.set(full, {
              path: full,
              parent: dir,
              name: entry.name,
              directFiles: 0,
              totalFiles: 0,
              totalBytes: 0
            });
          }
          continue;
        }
        if (!entry.isFile()) continue;
        const lowerName = entry.name.toLowerCase();
        if (LIBRARY_SKIP_FILE_NAMES.includes(lowerName)) continue;
        if (LIBRARY_SKIP_FILE_SUFFIXES.some((suffix) => lowerName.endsWith(suffix))) continue;
        if (entry.name.startsWith("~$")) continue;
        let size = 0;
        let modified = (/* @__PURE__ */ new Date(0)).toISOString();
        try {
          const info = (0, import_fs3.statSync)(full);
          size = info.size;
          modified = info.mtime.toISOString();
        } catch {
          continue;
        }
        if (size > LIBRARY_MAX_FILE_BYTES) continue;
        const ext = import_path10.default.extname(entry.name).toLowerCase().replace(".", "") || null;
        const manualCategory = manual.get(full);
        const auto = guessLibraryCategory(relativeOf(root, full));
        files.push({
          path: full,
          dir,
          name: entry.name,
          ext,
          sizeBytes: size,
          modifiedAt: modified,
          category: manualCategory ?? auto,
          categorySource: manualCategory ? "manual" : "auto"
        });
        row.directFiles += 1;
        row.totalBytes += size;
        scanState.scanned = files.length;
      }
      dirRows.set(dir, row);
    }
    const sorted = [...dirRows.values()].sort((left, right) => right.path.length - left.path.length);
    for (const dir of sorted) {
      dir.totalFiles += dir.directFiles;
      const parent = dirRows.get(dir.parent);
      if (parent) {
        parent.totalFiles += dir.totalFiles;
        parent.totalBytes += dir.totalBytes;
      }
    }
    clearIndex();
    const batchSize = 2e3;
    for (let index = 0; index < files.length; index += batchSize) {
      insertFiles(files.slice(index, index + batchSize));
    }
    replaceDirs([...dirRows.values()]);
    const scannedAt = (/* @__PURE__ */ new Date()).toISOString();
    setSetting(KEY_LAST_SCAN, scannedAt);
    const byCategory = countByCategory();
    const elapsedMs = Date.now() - startedAt;
    logger.info(`\u8D44\u6599\u5E93\u626B\u63CF\u5B8C\u6210\uFF1A${files.length} \u4E2A\u6587\u4EF6\uFF0C\u7528\u65F6 ${Math.round(elapsedMs / 1e3)} \u79D2`);
    return {
      totalFiles: files.length,
      totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      byCategory,
      elapsedMs
    };
  } finally {
    scanState.scanning = false;
    scanState.currentDir = "";
  }
}
function getLibraryStats() {
  const { totalFiles, totalBytes } = totals();
  return {
    totalFiles,
    totalBytes,
    byCategory: countByCategory(),
    lastScanAt: getSetting(KEY_LAST_SCAN),
    scanning: scanState.scanning,
    scanned: scanState.scanned,
    currentDir: scanState.currentDir
  };
}
function queryLibrary(query) {
  if (totals().totalFiles === 0) {
    throw new AppError("\u7D22\u5F15\u662F\u7A7A\u7684\uFF0C\u5148\u70B9\u201C\u91CD\u5EFA\u7D22\u5F15\u201D\u626B\u4E00\u904D G:\\lc");
  }
  return listFiles(query);
}
function libraryTree(parent) {
  const root = getLibraryRoot();
  return listChildDirs(parent || root);
}
function setFileCategory2(filePath, category) {
  if (!existsPath(filePath)) throw new AppError("\u7D22\u5F15\u91CC\u6CA1\u6709\u8FD9\u4E2A\u6587\u4EF6\uFF0C\u5148\u91CD\u5EFA\u7D22\u5F15");
  setFileCategory(filePath, category);
  return getLibraryStats();
}
function setDirCategory2(dirPath, category) {
  const root = getLibraryRoot();
  const resolved = import_path10.default.resolve(dirPath);
  if (resolved !== import_path10.default.resolve(root) && !resolved.startsWith(import_path10.default.resolve(root) + import_path10.default.sep)) {
    throw new AppError("\u53EA\u80FD\u5F52\u7C7B\u8D44\u6599\u5E93\u6839\u76EE\u5F55\u4E0B\u7684\u6587\u4EF6\u5939");
  }
  return setDirCategory(resolved, category);
}
function assertInsideLibrary(filePath) {
  const root = import_path10.default.resolve(getLibraryRoot());
  const target = import_path10.default.resolve(filePath);
  if (target !== root && !target.startsWith(root + import_path10.default.sep)) {
    throw new AppError("\u53EA\u80FD\u64CD\u4F5C\u8D44\u6599\u5E93\u76EE\u5F55\u4E0B\u7684\u6587\u4EF6");
  }
  if (!(0, import_fs3.existsSync)(target)) throw new AppError("\u6587\u4EF6\u5DF2\u88AB\u79FB\u52A8\u6216\u5220\u9664\uFF0C\u8BF7\u91CD\u5EFA\u7D22\u5F15");
  return target;
}
async function openLibraryFile(filePath) {
  const target = assertInsideLibrary(filePath);
  const failure = await import_electron6.shell.openPath(target);
  if (failure.length > 0) throw new AppError(`\u6253\u5F00\u5931\u8D25\uFF1A${failure}`);
}
function revealLibraryFile(filePath) {
  import_electron6.shell.showItemInFolder(assertInsideLibrary(filePath));
}
function exportLibraryIndex() {
  const root = getLibraryRoot();
  const outDir = import_path10.default.join(root, "AI\u4EA7\u51FA", "\u8D44\u6599\u7D22\u5F15");
  (0, import_fs3.mkdirSync)(outDir, { recursive: true });
  const page = listFiles({ page: 1, pageSize: 500 });
  if (page.total === 0) throw new AppError("\u7D22\u5F15\u662F\u7A7A\u7684\uFF0C\u5148\u91CD\u5EFA\u7D22\u5F15");
  const all = [];
  for (let current = 1; current <= Math.ceil(page.total / 500); current += 1) {
    all.push(...listFiles({ page: current, pageSize: 500 }).items);
  }
  const jsonPath = import_path10.default.join(outDir, "\u8D44\u6599\u7D22\u5F15.json");
  const csvPath = import_path10.default.join(outDir, "\u8D44\u6599\u7D22\u5F15.csv");
  const summary = {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    root,
    totalFiles: all.length,
    byCategory: countByCategory(),
    files: all.map((file) => ({
      path: file.path,
      category: file.category,
      size: file.sizeBytes,
      modifiedAt: file.modifiedAt
    }))
  };
  (0, import_fs3.writeFileSync)(jsonPath, JSON.stringify(summary), "utf8");
  const header = "\u5206\u7C7B,\u6587\u4EF6\u540D,\u5927\u5C0F(\u5B57\u8282),\u4FEE\u6539\u65F6\u95F4,\u7EDD\u5BF9\u8DEF\u5F84\n";
  const rows = all.map(
    (file) => [
      file.category === "closed" ? "\u95ED\u5F0F" : file.category === "open" ? "\u5F00\u5F0F" : "\u672A\u5206\u7C7B",
      `"${file.name.replace(/"/g, '""')}"`,
      String(file.sizeBytes),
      file.modifiedAt,
      `"${file.path.replace(/"/g, '""')}"`
    ].join(",")
  ).join("\n");
  (0, import_fs3.writeFileSync)(csvPath, `${header}${rows}
`, "utf8");
  logger.info(`\u7D22\u5F15\u5DF2\u5BFC\u51FA\uFF1A${jsonPath}`);
  return { jsonPath, csvPath, totalFiles: all.length };
}

// cooling-platform/src/main/ipc/libraryIpc.ts
var emptySchema2 = external_exports.undefined();
var categorySchema2 = external_exports.enum(["closed", "open", "other"]);
var querySchema = external_exports.object({
  keyword: external_exports.string().max(200).optional(),
  category: categorySchema2.optional(),
  dir: external_exports.string().max(500).optional(),
  ext: external_exports.string().max(20).optional(),
  exts: external_exports.array(external_exports.string().max(20)).max(30).optional(),
  page: external_exports.number().int().min(1).optional(),
  pageSize: external_exports.number().int().min(10).max(500).optional()
});
var pathSchema = external_exports.string().trim().min(3, "\u7F3A\u5C11\u8DEF\u5F84").max(500);
var setCategorySchema = external_exports.object({
  path: pathSchema,
  category: categorySchema2
});
var setDirSchema = external_exports.object({
  dir: pathSchema,
  category: categorySchema2
});
function registerLibraryIpc() {
  handle(CHANNELS.library.scan, emptySchema2, () => scanLibrary());
  handle(CHANNELS.library.stats, emptySchema2, () => getLibraryStats());
  handle(CHANNELS.library.query, querySchema, (input) => queryLibrary(input));
  handle(
    CHANNELS.library.tree,
    external_exports.string().max(500).optional(),
    (parent) => libraryTree(parent ?? getLibraryRoot())
  );
  handle(
    CHANNELS.library.setCategory,
    setCategorySchema,
    (input) => setFileCategory2(input.path, input.category)
  );
  handle(
    CHANNELS.library.setDirCategory,
    setDirSchema,
    (input) => setDirCategory2(input.dir, input.category)
  );
  handle(CHANNELS.library.open, pathSchema, (target) => openLibraryFile(target));
  handle(CHANNELS.library.reveal, pathSchema, (target) => revealLibraryFile(target));
  handle(CHANNELS.library.exportIndex, emptySchema2, () => exportLibraryIndex());
}

// cooling-platform/src/main/services/projectService.ts
var import_crypto3 = require("crypto");
function normalizeText2(value) {
  if (value === null || value === void 0) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
function listProjects2(query) {
  return listProjects(query);
}
function getProject(id) {
  const project = findById2(id);
  if (!project) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return project;
}
async function createProject(input) {
  const code = input.code.trim();
  const name = input.name.trim();
  if (existsByCode(code)) {
    throw new AppError("\u7F16\u53F7\u5DF2\u5B58\u5728");
  }
  const projectDir = await ensureProjectDirs(await getWritableRootDir(), code);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const project = {
    id: (0, import_crypto3.randomUUID)(),
    code,
    name,
    customer: normalizeText2(input.customer),
    contractNo: normalizeText2(input.contractNo),
    towerType: normalizeText2(input.towerType),
    status: input.status ?? "\u8BBE\u8BA1\u4E2D",
    rootDir: projectDir,
    remark: normalizeText2(input.remark),
    deletedAt: null,
    createdAt: now,
    updatedAt: now
  };
  try {
    insertProject(project);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE")) {
      throw new AppError("\u7F16\u53F7\u5DF2\u5B58\u5728");
    }
    throw new AppError(`\u4FDD\u5B58\u9879\u76EE\u5931\u8D25\uFF1A${error instanceof Error ? error.message : "\u672A\u77E5\u9519\u8BEF"}`);
  }
  logger.info(`\u65B0\u5EFA\u9879\u76EE ${project.code}\uFF08${project.name}\uFF09`);
  return project;
}
function updateProject(input) {
  const current = findById2(input.id);
  if (!current) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  const patch = {};
  if (input.patch.name !== void 0) {
    const name = input.patch.name.trim();
    if (!name) throw new AppError("\u9879\u76EE\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
    patch.name = name;
  }
  if (input.patch.customer !== void 0) patch.customer = normalizeText2(input.patch.customer);
  if (input.patch.contractNo !== void 0) patch.contractNo = normalizeText2(input.patch.contractNo);
  if (input.patch.towerType !== void 0) patch.towerType = normalizeText2(input.patch.towerType);
  if (input.patch.remark !== void 0) patch.remark = normalizeText2(input.patch.remark);
  if (input.patch.status !== void 0) patch.status = input.patch.status;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  applyPatch(current.id, patch, now);
  const updated = findById2(current.id);
  if (!updated) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  logger.info(`\u66F4\u65B0\u9879\u76EE ${updated.code}`);
  return updated;
}
function removeProject(id) {
  const current = findById2(id);
  if (!current) throw new AppError("\u9879\u76EE\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  softDelete(current.id, (/* @__PURE__ */ new Date()).toISOString());
  logger.info(`\u8F6F\u5220\u9664\u9879\u76EE ${current.code}`);
}

// cooling-platform/src/main/ipc/projectIpc.ts
var statusSchema = external_exports.enum(["\u8BBE\u8BA1\u4E2D", "\u5207\u5272\u4E2D", "\u7EC4\u88C5\u4E2D", "\u5DF2\u4EA4\u4ED8", "\u5DF2\u6682\u505C"]);
var codeSchema = external_exports.string().trim().min(1, "\u9879\u76EE\u7F16\u53F7\u4E0D\u80FD\u4E3A\u7A7A").max(PROJECT_CODE_MAX_LENGTH, `\u9879\u76EE\u7F16\u53F7\u4E0D\u80FD\u8D85\u8FC7 ${PROJECT_CODE_MAX_LENGTH} \u4E2A\u5B57\u7B26`).regex(PROJECT_CODE_PATTERN, "\u9879\u76EE\u7F16\u53F7\u53EA\u80FD\u5305\u542B\u4E2D\u6587\u3001\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u77ED\u6A2A\u7EBF");
var listSchema2 = external_exports.object({
  keyword: external_exports.string().trim().max(60).optional(),
  status: statusSchema.optional()
}).optional();
var createSchema2 = external_exports.object({
  code: codeSchema,
  name: external_exports.string().trim().min(1, "\u9879\u76EE\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A").max(80, "\u9879\u76EE\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 80 \u4E2A\u5B57\u7B26"),
  customer: external_exports.string().trim().max(60).optional(),
  contractNo: external_exports.string().trim().max(60).optional(),
  towerType: external_exports.string().trim().max(60).optional(),
  status: statusSchema.optional(),
  remark: external_exports.string().trim().max(500).optional()
});
var updateSchema2 = external_exports.object({
  id: external_exports.string().min(1),
  patch: external_exports.object({
    name: external_exports.string().trim().min(1, "\u9879\u76EE\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A").max(80).optional(),
    customer: external_exports.string().trim().max(60).nullable().optional(),
    contractNo: external_exports.string().trim().max(60).nullable().optional(),
    towerType: external_exports.string().trim().max(60).nullable().optional(),
    status: statusSchema.optional(),
    remark: external_exports.string().trim().max(500).nullable().optional()
  })
});
function registerProjectIpc() {
  handle(CHANNELS.project.list, listSchema2, (query) => listProjects2(query ?? {}));
  handle(CHANNELS.project.get, external_exports.string().min(1, "\u9879\u76EE ID \u4E0D\u80FD\u4E3A\u7A7A"), (id) => getProject(id));
  handle(CHANNELS.project.create, createSchema2, (input) => createProject(input));
  handle(CHANNELS.project.update, updateSchema2, (input) => updateProject(input));
  handle(CHANNELS.project.remove, external_exports.string().min(1, "\u9879\u76EE ID \u4E0D\u80FD\u4E3A\u7A7A"), (id) => {
    removeProject(id);
  });
}

// cooling-platform/src/main/ipc/settingsIpc.ts
var import_electron7 = require("electron");
var emptySchema3 = external_exports.undefined();
var setSchema = external_exports.object({
  patch: external_exports.object({
    rootDir: external_exports.string().trim().min(1, "\u8D44\u6599\u6839\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A").max(260).optional(),
    libraryRoot: external_exports.string().trim().min(1, "\u8D44\u6599\u5E93\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A").max(260).optional(),
    backupKeep: external_exports.number().int().min(1).max(365).optional()
  })
});
async function pickDirectory(title, defaultPath) {
  const options = {
    title,
    defaultPath,
    properties: ["openDirectory"]
  };
  const parent = import_electron7.BrowserWindow.getFocusedWindow();
  const picked = parent ? await import_electron7.dialog.showOpenDialog(parent, options) : await import_electron7.dialog.showOpenDialog(options);
  if (picked.canceled || picked.filePaths.length === 0) return null;
  return picked.filePaths[0] ?? null;
}
function registerSettingsIpc() {
  handle(CHANNELS.settings.get, emptySchema3, () => getSettings());
  handle(CHANNELS.settings.set, setSchema, (input) => updateSettings(input.patch));
  handle(
    CHANNELS.settings.pickRootDir,
    emptySchema3,
    () => pickDirectory("\u9009\u62E9\u9879\u76EE\u8D44\u6599\u6839\u76EE\u5F55", getSettings().rootDir)
  );
  handle(
    CHANNELS.settings.pickLibraryRoot,
    emptySchema3,
    () => pickDirectory("\u9009\u62E9\u8D44\u6599\u5E93\u6839\u76EE\u5F55\uFF08\u65E2\u6709\u6587\u4EF6\u6240\u5728\u5904\uFF0C\u4E0D\u4F1A\u642C\u52A8\u6587\u4EF6\uFF09", getSettings().libraryRoot)
  );
}

// cooling-platform/src/main/ipc/workspaceIpc.ts
var import_electron9 = require("electron");

// cooling-platform/src/main/services/workspaceService.ts
var import_fs4 = require("fs");
var import_path11 = __toESM(require("path"));
var import_electron8 = require("electron");

// cooling-platform/src/main/repo/workspaceRepo.ts
var import_crypto4 = require("crypto");
function toKind(value) {
  return isFileKind(value) ? value : "other";
}
function emptyKinds() {
  const record = {};
  for (const kind of FILE_KINDS) record[kind] = 0;
  return record;
}
function mapFile2(row) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    path: row.path,
    dir: row.dir,
    name: row.name,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    modifiedAt: row.modified_at,
    kind: toKind(row.kind)
  };
}
function listWorkspaces() {
  const db = getDb();
  const rows = db.prepare("SELECT id, name, note, created_at, updated_at FROM workspaces ORDER BY updated_at DESC").all();
  const counts = db.prepare("SELECT workspace_id, kind, COUNT(*) AS count FROM workspace_files GROUP BY workspace_id, kind").all();
  const map = /* @__PURE__ */ new Map();
  for (const row of counts) {
    const kinds = map.get(row.workspace_id) ?? emptyKinds();
    kinds[toKind(row.kind)] += row.count;
    map.set(row.workspace_id, kinds);
  }
  return rows.map((row) => {
    const byKind = map.get(row.id) ?? emptyKinds();
    const total = FILE_KINDS.reduce((sum, kind) => sum + byKind[kind], 0);
    return {
      id: row.id,
      name: row.name,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      fileCount: total,
      byKind
    };
  });
}
function findWorkspace(id) {
  return listWorkspaces().find((item) => item.id === id) ?? null;
}
function createWorkspace(name, note) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const id = (0, import_crypto4.randomUUID)();
  getDb().prepare("INSERT INTO workspaces (id, name, note, created_at, updated_at) VALUES (@id, @name, @note, @now, @now)").run({ id, name, note, now });
  return {
    id,
    name,
    note,
    createdAt: now,
    updatedAt: now,
    fileCount: 0,
    byKind: emptyKinds()
  };
}
function updateWorkspace(id, patch) {
  const assignments = [];
  const params = { id, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  if (patch.name !== void 0) {
    assignments.push("name = @name");
    params.name = patch.name;
  }
  if (patch.note !== void 0) {
    assignments.push("note = @note");
    params.note = patch.note;
  }
  if (assignments.length === 0) return;
  getDb().prepare(`UPDATE workspaces SET ${assignments.join(", ")}, updated_at = @updatedAt WHERE id = @id`).run(params);
}
function deleteWorkspace(id) {
  getDb().prepare("DELETE FROM workspaces WHERE id = ?").run(id);
}
function touchWorkspace(id) {
  getDb().prepare("UPDATE workspaces SET updated_at = @now WHERE id = @id").run({
    id,
    now: (/* @__PURE__ */ new Date()).toISOString()
  });
}
function listRoots(workspaceId) {
  const rows = getDb().prepare("SELECT id, path, is_dir, added_at FROM workspace_roots WHERE workspace_id = ? ORDER BY added_at").all(workspaceId);
  return rows.map((row) => ({ id: row.id, path: row.path, isDir: row.is_dir === 1, addedAt: row.added_at }));
}
function insertRoot(workspaceId, rootPath, isDir) {
  const exists = getDb().prepare("SELECT 1 FROM workspace_roots WHERE workspace_id = ? AND path = ? LIMIT 1").get(workspaceId, rootPath);
  if (exists) return;
  getDb().prepare(
    "INSERT OR IGNORE INTO workspace_roots (id, workspace_id, path, is_dir, added_at) VALUES (@id, @ws, @path, @isDir, @now)"
  ).run({
    id: (0, import_crypto4.randomUUID)(),
    ws: workspaceId,
    path: rootPath,
    isDir: isDir ? 1 : 0,
    now: (/* @__PURE__ */ new Date()).toISOString()
  });
}
function deleteRoot(workspaceId, rootPath) {
  getDb().prepare("DELETE FROM workspace_roots WHERE workspace_id = ? AND path = ?").run(workspaceId, rootPath);
}
function clearFiles(workspaceId) {
  getDb().prepare("DELETE FROM workspace_files WHERE workspace_id = ?").run(workspaceId);
}
function insertFiles2(workspaceId, files) {
  const db = getDb();
  const insert = db.prepare(
    `INSERT OR REPLACE INTO workspace_files (workspace_id, path, dir, name, ext, size_bytes, modified_at, kind, scanned_at)
     VALUES (@workspaceId, @path, @dir, @name, @ext, @sizeBytes, @modifiedAt, @kind, @scannedAt)`
  );
  const write2 = db.transaction((rows) => {
    for (const row of rows) insert.run({ ...row, workspaceId, scannedAt: (/* @__PURE__ */ new Date()).toISOString() });
  });
  write2(files);
}
function escapeLike2(value) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
function buildWhere2(query) {
  const conditions = [];
  const params = {};
  if (query.workspaceId) {
    conditions.push("f.workspace_id = @workspaceId");
    params.workspaceId = query.workspaceId;
  }
  if (query.kind) {
    conditions.push("f.kind = @kind");
    params.kind = query.kind;
  }
  const tokens = (query.keyword ?? "").trim().split(/\s+/).filter((token) => token.length > 0);
  tokens.forEach((token, tokenIndex) => {
    const variants = searchKeywordVariants(token);
    const parts = [];
    variants.forEach((variant, variantIndex) => {
      const key = `kw${tokenIndex}_${variantIndex}`;
      params[key] = `%${escapeLike2(variant)}%`;
      parts.push(`(f.name LIKE @${key} ESCAPE '\\' OR f.dir LIKE @${key} ESCAPE '\\')`);
    });
    conditions.push(`(${parts.join(" OR ")})`);
  });
  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params
  };
}
function listFiles2(query) {
  const db = getDb();
  const pageSize = Math.min(Math.max(query.pageSize ?? 50, 10), 500);
  const page = Math.max(query.page ?? 1, 1);
  const offset = (page - 1) * pageSize;
  const { where, params } = buildWhere2(query);
  const firstToken = (query.keyword ?? "").trim().split(/\s+/)[0] ?? "";
  const rankParams = {};
  let orderBy = "f.modified_at DESC, f.path ASC";
  if (firstToken) {
    const escaped = escapeLike2(firstToken);
    rankParams.rankPrefix = `${escaped}%`;
    rankParams.rankAny = `%${escaped}%`;
    orderBy = `CASE WHEN f.name LIKE @rankPrefix ESCAPE '\\' THEN 0 WHEN f.name LIKE @rankAny ESCAPE '\\' THEN 1 ELSE 2 END, f.modified_at DESC, f.path ASC`;
  }
  const total = db.prepare(`SELECT COUNT(*) AS count FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id ${where}`).get(params).count;
  const rows = db.prepare(
    `SELECT f.id, f.workspace_id, w.name AS workspace_name, f.path, f.dir, f.name,
              f.ext, f.size_bytes, f.modified_at, f.kind
       FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id ${where}
       ORDER BY ${orderBy}
       LIMIT @limit OFFSET @offset`
  ).all({ ...params, ...rankParams, limit: pageSize, offset });
  return { items: rows.map(mapFile2), total, page, pageSize };
}
function findFile(id) {
  const row = getDb().prepare(
    `SELECT f.id, f.workspace_id, w.name AS workspace_name, f.path, f.dir, f.name,
              f.ext, f.size_bytes, f.modified_at, f.kind
       FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id WHERE f.id = ?`
  ).get(id);
  return row ? mapFile2(row) : null;
}
function workspaceDetail(id) {
  const workspace = findWorkspace(id);
  if (!workspace) return null;
  return { workspace, roots: listRoots(id) };
}

// cooling-platform/src/main/services/workspaceService.ts
function assertWorkspace(id) {
  const workspace = listWorkspaces().find((item) => item.id === id);
  if (!workspace) throw new AppError("\u8BE5\u7A97\u53E3\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return workspace;
}
function listAllWorkspaces() {
  return listWorkspaces();
}
function createWorkspace2(name) {
  const trimmed = (name ?? "").trim();
  return createWorkspace(trimmed.length > 0 ? trimmed : `\u65B0\u7A97\u53E3 ${(/* @__PURE__ */ new Date()).toLocaleDateString("zh-CN")}`, null);
}
function renameWorkspace(id, patch) {
  assertWorkspace(id);
  if (patch.name !== void 0) {
    const name = patch.name.trim();
    if (!name) throw new AppError("\u7A97\u53E3\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
    updateWorkspace(id, { name });
  }
  if (patch.note !== void 0) updateWorkspace(id, { note: patch.note });
  touchWorkspace(id);
  return assertWorkspace(id);
}
function removeWorkspace(id) {
  assertWorkspace(id);
  deleteWorkspace(id);
}
function isSkippedDir(name) {
  return LIBRARY_SKIP_DIR_NAMES.includes(name);
}
function isSkippedFile(name) {
  const lower = name.toLowerCase();
  if (name.startsWith("~$")) return true;
  return LIBRARY_SKIP_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}
function collectFromDir(dir, output) {
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    let entries;
    try {
      entries = (0, import_fs4.readdirSync)(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = import_path11.default.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".")) continue;
        if (isSkippedDir(entry.name)) continue;
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isSkippedFile(entry.name)) continue;
      let size = 0;
      let modified = (/* @__PURE__ */ new Date(0)).toISOString();
      try {
        const info = (0, import_fs4.statSync)(full);
        size = info.size;
        modified = info.mtime.toISOString();
      } catch {
        continue;
      }
      const ext = import_path11.default.extname(entry.name).toLowerCase().replace(".", "") || null;
      output.push({
        path: full,
        dir: current,
        name: entry.name,
        ext,
        sizeBytes: size,
        modifiedAt: modified,
        kind: classifyFileKind(ext)
      });
    }
  }
}
function scanRoots(workspaceId) {
  const roots = listRoots(workspaceId);
  clearFiles(workspaceId);
  const files = [];
  for (const root of roots) {
    if (!(0, import_fs4.existsSync)(root.path)) continue;
    if (root.isDir) {
      collectFromDir(root.path, files);
      continue;
    }
    try {
      const info = (0, import_fs4.statSync)(root.path);
      const ext = import_path11.default.extname(root.path).toLowerCase().replace(".", "") || null;
      files.push({
        path: root.path,
        dir: import_path11.default.dirname(root.path),
        name: import_path11.default.basename(root.path),
        ext,
        sizeBytes: info.size,
        modifiedAt: info.mtime.toISOString(),
        kind: classifyFileKind(ext)
      });
    } catch {
      continue;
    }
  }
  insertFiles2(workspaceId, files);
  logger.info(`\u7A97\u53E3 ${workspaceId} \u626B\u63CF\u5B8C\u6210\uFF1A${files.length} \u4E2A\u6587\u4EF6`);
}
function addPaths(workspaceId, paths) {
  assertWorkspace(workspaceId);
  const accepted = paths.map((item) => item.trim()).filter((item) => item.length > 0);
  if (accepted.length === 0) throw new AppError("\u6CA1\u6709\u53EF\u6DFB\u52A0\u7684\u6587\u4EF6\u6216\u6587\u4EF6\u5939");
  let added = 0;
  for (const item of accepted) {
    if (!(0, import_fs4.existsSync)(item)) continue;
    const info = (0, import_fs4.statSync)(item);
    insertRoot(workspaceId, item, info.isDirectory());
    added += 1;
  }
  if (added === 0) throw new AppError("\u8DEF\u5F84\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BBF\u95EE");
  scanRoots(workspaceId);
  touchWorkspace(workspaceId);
  const detail = workspaceDetail(workspaceId);
  if (!detail) throw new AppError("\u8BE5\u7A97\u53E3\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return detail;
}
function removeRoot(workspaceId, rootPath) {
  assertWorkspace(workspaceId);
  deleteRoot(workspaceId, rootPath);
  scanRoots(workspaceId);
  touchWorkspace(workspaceId);
  const detail = workspaceDetail(workspaceId);
  if (!detail) throw new AppError("\u8BE5\u7A97\u53E3\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return detail;
}
function rescanWorkspace(workspaceId) {
  assertWorkspace(workspaceId);
  scanRoots(workspaceId);
  touchWorkspace(workspaceId);
  const detail = workspaceDetail(workspaceId);
  if (!detail) throw new AppError("\u8BE5\u7A97\u53E3\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return detail;
}
function queryWorkspaceFiles(query) {
  return listFiles2(query);
}
function resolveWorkspaceDetail(id) {
  const detail = workspaceDetail(id);
  if (!detail) throw new AppError("\u8BE5\u7A97\u53E3\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664");
  return detail;
}
function resolveFile(id) {
  const file = findFile(id);
  if (!file) throw new AppError("\u6587\u4EF6\u8BB0\u5F55\u4E0D\u5B58\u5728\uFF0C\u91CD\u65B0\u626B\u4E00\u904D\u7A97\u53E3");
  if (!(0, import_fs4.existsSync)(file.path)) throw new AppError("\u6587\u4EF6\u5DF2\u88AB\u79FB\u52A8\u6216\u5220\u9664");
  return file;
}
async function openWorkspaceFile(id) {
  const file = resolveFile(id);
  const failure = await import_electron8.shell.openPath(file.path);
  if (failure.length > 0) throw new AppError(`\u6253\u5F00\u5931\u8D25\uFF1A${failure}`);
}
function revealWorkspaceFile(id) {
  import_electron8.shell.showItemInFolder(resolveFile(id).path);
}

// cooling-platform/src/main/ipc/workspaceIpc.ts
var emptySchema4 = external_exports.undefined();
var idSchema2 = external_exports.string().trim().min(1, "\u7F3A\u5C11\u7A97\u53E3 ID").max(80);
var kindSchema = external_exports.enum([
  "inventor",
  "cad",
  "sheet",
  "doc",
  "pdf",
  "image",
  "model3d",
  "archive",
  "other"
]);
var querySchema2 = external_exports.object({
  workspaceId: idSchema2.optional(),
  keyword: external_exports.string().max(200).optional(),
  kind: kindSchema.optional(),
  page: external_exports.number().int().min(1).optional(),
  pageSize: external_exports.number().int().min(10).max(500).optional()
});
var renameSchema = external_exports.object({
  id: idSchema2,
  patch: external_exports.object({
    name: external_exports.string().trim().min(1).max(60).optional(),
    note: external_exports.string().max(500).nullable().optional()
  })
});
var addPathsSchema = external_exports.object({
  workspaceId: idSchema2,
  paths: external_exports.array(external_exports.string().trim().min(1).max(1e3)).min(1).max(200)
});
function registerWorkspaceIpc() {
  handle(CHANNELS.workspace.list, emptySchema4, () => listAllWorkspaces());
  handle(CHANNELS.workspace.detail, idSchema2, (id) => resolveWorkspaceDetail(id));
  handle(CHANNELS.workspace.create, external_exports.string().max(60).optional(), (name) => createWorkspace2(name));
  handle(CHANNELS.workspace.rename, renameSchema, (input) => renameWorkspace(input.id, input.patch));
  handle(CHANNELS.workspace.remove, idSchema2, (id) => removeWorkspace(id));
  handle(
    CHANNELS.workspace.addPaths,
    addPathsSchema,
    (input) => addPaths(input.workspaceId, input.paths)
  );
  handle(
    CHANNELS.workspace.pickAndAdd,
    external_exports.object({ workspaceId: idSchema2, mode: external_exports.enum(["file", "directory"]) }),
    async (input) => {
      const window = import_electron9.BrowserWindow.getFocusedWindow() ?? import_electron9.BrowserWindow.getAllWindows()[0];
      const picked = input.mode === "directory" ? await import_electron9.dialog.showOpenDialog(window, {
        title: "\u9009\u62E9\u51B7\u5374\u5854\u8D44\u6599\u6587\u4EF6\u5939",
        properties: ["openDirectory"]
      }) : await import_electron9.dialog.showOpenDialog(window, {
        title: "\u9009\u62E9\u51B7\u5374\u5854\u6587\u4EF6",
        properties: ["openFile", "multiSelections"]
      });
      if (picked.canceled || picked.filePaths.length === 0) return null;
      return addPaths(input.workspaceId, picked.filePaths);
    }
  );
  handle(
    CHANNELS.workspace.removeRoot,
    external_exports.object({ workspaceId: idSchema2, rootPath: external_exports.string().trim().min(1).max(1e3) }),
    (input) => removeRoot(input.workspaceId, input.rootPath)
  );
  handle(CHANNELS.workspace.rescan, idSchema2, (id) => rescanWorkspace(id));
  handle(CHANNELS.workspace.query, querySchema2, (input) => queryWorkspaceFiles(input));
  handle(CHANNELS.workspace.open, external_exports.number().int().positive(), (id) => openWorkspaceFile(id));
  handle(CHANNELS.workspace.reveal, external_exports.number().int().positive(), (id) => revealWorkspaceFile(id));
}

// cooling-platform/src/main/ipc/registerIpc.ts
function handle(channel, schema, handler) {
  import_electron10.ipcMain.handle(channel, async (_event, raw) => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      logger.warn(`IPC \u5165\u53C2\u6821\u9A8C\u5931\u8D25\uFF1A${channel}`, parsed.error.issues.map((issue) => issue.message).join("\uFF1B"));
      return fail("\u53C2\u6570\u4E0D\u5408\u6CD5");
    }
    try {
      return ok(await handler(parsed.data));
    } catch (error) {
      logger.error(`IPC \u5904\u7406\u5931\u8D25\uFF1A${channel}`, error);
      return fail(toErrorMessage(error));
    }
  });
}
function registerAllIpc() {
  registerAppIpc();
  registerProjectIpc();
  registerAttachmentIpc();
  registerDrawingIpc();
  registerLibraryIpc();
  registerWorkspaceIpc();
  registerSettingsIpc();
  logger.info("IPC \u901A\u9053\u6CE8\u518C\u5B8C\u6210");
}

// harness_workspace.ts
import_electron11.app.setName("CoolingPlatform");
import_electron11.app.setPath("userData", "D:\\_ai_temp\\cp_p1\\harness-data-ws");
var OUT = "D:\\_ai_temp\\cp_p1\\cooling-platform\\out";
var ROOT = "D:\\_ai_temp\\cp_p1\\ws-root";
var SHOT = "G:\\lc\\AI\u4EA7\u51FA\\\u51B7\u5374\u5854\u6280\u672F\u5E73\u53F0\\\u9879\u76EE\u6587\u4EF6\u754C\u9762.png";
function log(label, value) {
  console.log("[WS] " + label + " => " + JSON.stringify(value));
}
async function main() {
  await import_electron11.app.whenReady();
  const db = await initDb();
  const versions = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
  log("\u8FC1\u79FB\u7248\u672C", versions.map((row) => row.version));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'workspace%' ORDER BY name").all();
  log("\u7A97\u53E3\u8868", tables.map((row) => row.name));
  try {
    (0, import_fs5.rmSync)(ROOT, { recursive: true, force: true });
  } catch {
    console.log("[WS] \u65E7\u76EE\u5F55\u88AB\u5360\u7528\uFF0C\u8DF3\u8FC7\u6E05\u7406");
  }
  const dirs = [
    "100T \u95ED\u5F0F\u5854\\\u56FE\u7EB8",
    "100T \u95ED\u5F0F\u5854\\Inventor \u6A21\u578B",
    "100T \u95ED\u5F0F\u5854\\\u914D\u7F6E\u5355",
    "100\u5428 \u5F00\u5F0F\u5854\\\u56FE\u7EB8",
    "\u516C\u5171\\\u6587\u6863",
    "100T \u95ED\u5F0F\u5854\\OldVersions",
    "100T \u95ED\u5F0F\u5854\\node_modules"
  ];
  for (const dir of dirs) (0, import_fs5.mkdirSync)(import_path12.default.join(ROOT, dir), { recursive: true });
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\\u56FE\u7EB8\\100T-\u603B\u88C5\u56FE.dwg"), "a".repeat(120));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\\u56FE\u7EB8\\100T-\u57FA\u7840\u56FE.dxf"), "b".repeat(60));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\Inventor \u6A21\u578B\\100T-\u5854\u4F53.ipt"), "c".repeat(200));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\Inventor \u6A21\u578B\\100T-\u652F\u67B6.iam"), "d".repeat(180));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\Inventor \u6A21\u578B\\100T-\u5854\u4F53.idw"), "e".repeat(90));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\\u914D\u7F6E\u5355\\100T\u914D\u7F6E\u5355.xlsx"), "f".repeat(40));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\\u914D\u7F6E\u5355\\100T-\u62A5\u4EF7\u5355.csv"), "g".repeat(20));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100\u5428 \u5F00\u5F0F\u5854\\\u56FE\u7EB8\\100\u5428-\u57FA\u7840\u56FE.dwg"), "h".repeat(70));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100\u5428 \u5F00\u5F0F\u5854\\\u56FE\u7EB8\\100\u5428-\u5854\u4F53.dwg"), "i".repeat(70));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "\u516C\u5171\\\u6587\u6863\\\u5B89\u88C5\u8BF4\u660E.pdf"), "j".repeat(30));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "\u516C\u5171\\\u6587\u6863\\\u5907\u6CE8.txt"), "k".repeat(10));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\OldVersions\\\u65E7\u603B\u88C5.dwg"), "l".repeat(10));
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\node_modules\\x.js"), "m".repeat(10));
  const wa = createWorkspace2("100T \u95ED\u5F0F\u5854");
  renameWorkspace(wa.id, { note: "2026 \u5E74\u51FA\u53E3\u9879\u76EE" });
  const detailA = addPaths(wa.id, [import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854")]);
  log("\u7A97\u53E3A \u6587\u4EF6\u6570", detailA.workspace.fileCount);
  log("\u7A97\u53E3A \u5206\u7C7B", detailA.workspace.byKind);
  log("\u7A97\u53E3A \u6765\u6E90", detailA.roots.map((root) => import_path12.default.basename(root.path)));
  const wb = createWorkspace2("100\u5428 \u5F00\u5F0F\u5854");
  const detailB = addPaths(wb.id, [import_path12.default.join(ROOT, "100\u5428 \u5F00\u5F0F\u5854\\\u56FE\u7EB8\\100\u5428-\u57FA\u7840\u56FE.dwg")]);
  log("\u7A97\u53E3B \u5355\u6587\u4EF6\u767B\u8BB0", { count: detailB.workspace.fileCount, roots: detailB.roots.length });
  log("\u5168\u90E8\u7A97\u53E3", listAllWorkspaces().map((item) => `${item.name}:${item.fileCount}`));
  log("A \u5185 Inventor", queryWorkspaceFiles({ workspaceId: wa.id, kind: "inventor" }).items.map((f) => f.name));
  log("A \u5185 CAD", queryWorkspaceFiles({ workspaceId: wa.id, kind: "cad" }).items.map((f) => f.name));
  log("A \u5185 \u8868\u683C", queryWorkspaceFiles({ workspaceId: wa.id, kind: "sheet" }).items.map((f) => f.name));
  log("\u8DF3\u8FC7 OldVersions/node_modules", queryWorkspaceFiles({ workspaceId: wa.id, keyword: "\u65E7\u603B\u88C5" }).total);
  log("A \u641C 100T", queryWorkspaceFiles({ workspaceId: wa.id, keyword: "100T" }).items.map((f) => f.name));
  log("A \u641C 100t \u5C0F\u5199", queryWorkspaceFiles({ workspaceId: wa.id, keyword: "100t" }).total);
  log("\u5168\u90E8\u7A97\u53E3\u641C 100T", queryWorkspaceFiles({ keyword: "100T" }).items.map((f) => `${f.workspaceName}/${f.name}`));
  log("\u5168\u90E8\u7A97\u53E3\u641C 100T + CAD", queryWorkspaceFiles({ keyword: "100T", kind: "cad" }).items.map((f) => f.name));
  log("\u641C \u652F\u67B6 + \u8868\u683C \u7EC4\u5408", queryWorkspaceFiles({ keyword: "100T \u914D\u7F6E" }).items.map((f) => f.name));
  log("\u641C 100\u5428", queryWorkspaceFiles({ keyword: "100\u5428" }).total);
  const firstId = queryWorkspaceFiles({ workspaceId: wa.id, keyword: "100T-\u603B\u88C5" }).items[0].id;
  log("\u6309 id \u53D6\u5230\u7684\u8DEF\u5F84\u5B58\u5728", (0, import_fs5.existsSync)(queryWorkspaceFiles({ workspaceId: wa.id }).items[0].path));
  try {
    openWorkspaceFile(firstId);
    log("\u6253\u5F00\u603B\u88C5\u56FE", "\u5DF2\u4EA4\u7ED9\u7CFB\u7EDF\u9ED8\u8BA4\u7A0B\u5E8F");
  } catch (error) {
    log("\u6253\u5F00\u5F02\u5E38", String(error));
  }
  (0, import_fs5.writeFileSync)(import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854\\\u914D\u7F6E\u5355\\100T-\u65B0\u98CE\u673A\u7EC4.xlsx"), "n".repeat(30));
  const rescanned = rescanWorkspace(wa.id);
  log("\u91CD\u626B\u540E\u6587\u4EF6\u6570", rescanned.workspace.fileCount);
  const afterRemove = removeRoot(wa.id, import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854"));
  log("\u79FB\u9664\u6765\u6E90\u540E\u6587\u4EF6\u6570", afterRemove.workspace.fileCount);
  addPaths(wa.id, [import_path12.default.join(ROOT, "100T \u95ED\u5F0F\u5854")]);
  addPaths(wa.id, [import_path12.default.join(ROOT, "\u516C\u5171")]);
  registerAllIpc();
  const win = new import_electron11.BrowserWindow({
    show: false,
    width: 1360,
    height: 940,
    webPreferences: {
      preload: import_path12.default.join(OUT, "preload", "index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  const messages = [];
  win.webContents.on("console-message", (_event, level, message) => {
    messages.push(level + ":" + message.slice(0, 140));
  });
  await win.loadFile(import_path12.default.join(OUT, "renderer", "index.html"), { hash: "/workspace" });
  await new Promise((resolve) => setTimeout(resolve, 2600));
  log("\u754C\u9762\u6587\u5B57", await win.webContents.executeJavaScript('document.body.innerText.replace(/\\s+/g," ").slice(0, 240)'));
  log(
    "\u5361\u7247\u7A97\u53E3",
    await win.webContents.executeJavaScript(
      `JSON.stringify({ cards: document.querySelectorAll('button[title=\u91CD\u547D\u540D]').length, miniCards: document.querySelectorAll('.grid.grid-cols-3 button').length })`
    )
  );
  await win.webContents.executeJavaScript(
    `(() => {
      const input = [...document.querySelectorAll('input')].find(i => i.placeholder.includes('\u8F93\u5165\u578B\u53F7'))
      if (!input) return 'no input'
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '100T')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return 'ok'
    })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 900));
  log(
    "\u67E5\u8BE2\u5361\u7247\u641C 100T",
    await win.webContents.executeJavaScript(
      `JSON.stringify({ rows: document.querySelectorAll('tbody tr').length, marks: document.querySelectorAll('mark').length, hint: document.body.innerText.match(/\u547D\u4E2D [0-9,]+ \u4E2A\u6587\u4EF6/)?.[0] ?? null })`
    )
  );
  await win.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '\u5168\u90E8\u5361\u7247')
      if (!btn) return 'no btn'
      btn.click()
      return 'ok'
    })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 800));
  log(
    "\u5207\u5230\u5168\u90E8\u5361\u7247",
    await win.webContents.executeJavaScript(
      `JSON.stringify({ rows: document.querySelectorAll('tbody tr').length, hint: document.body.innerText.match(/\u547D\u4E2D [0-9,]+ \u4E2A\u6587\u4EF6/)?.[0] ?? null })`
    )
  );
  await win.webContents.executeJavaScript(
    `(() => {
      const row = document.querySelector('tbody tr')
      const btn = [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '\u4FEE\u6539')
      btn.click()
      return 'ok'
    })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
  log(
    "\u4FEE\u6539\u5F39\u7A97",
    await win.webContents.executeJavaScript(
      `JSON.stringify({ title: document.body.innerText.includes('\u786E\u8BA4\u4FEE\u6539\u8FD9\u4E2A\u6587\u4EF6\uFF1F'), readonly: document.body.innerText.includes('\u672C\u5E73\u53F0\u5BF9\u539F\u6587\u4EF6\u53EA\u8BFB'), jump: document.body.innerText.includes('\u6253\u5F00\u539F\u6587\u4EF6\u76EE\u5F55') })`
    )
  );
  await win.webContents.executeJavaScript(
    `(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '\u53D6\u6D88' && x.offsetParent !== null); if (b) b.click(); return 'ok' })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  await win.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll('.grid.grid-cols-3 button')].find(b => b.textContent.includes('\u5168\u90E8\u6587\u4EF6'))
      if (!btn) return 'no mini'
      btn.click()
      return 'ok'
    })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 900));
  log(
    "\u70B9\u5361\u7247\u5185\u201C\u5168\u90E8\u6587\u4EF6\u201D",
    await win.webContents.executeJavaScript(
      `JSON.stringify({ rows: document.querySelectorAll('tbody tr').length, hint: document.body.innerText.match(/\u547D\u4E2D [0-9,]+ \u4E2A\u6587\u4EF6/)?.[0] ?? null })`
    )
  );
  log("\u6E32\u67D3\u5F02\u5E38", messages.filter((item) => item.startsWith("3:")));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const image = await win.webContents.capturePage();
  (0, import_fs5.mkdirSync)(import_path12.default.dirname(SHOT), { recursive: true });
  (await import("fs")).writeFileSync(SHOT, image.toPNG());
  log("\u622A\u56FE", SHOT);
  win.destroy();
  closeDb();
  log("\u5B8C\u6210", true);
}
main().catch((error) => {
  log("FATAL", error instanceof Error ? error.message : String(error));
}).finally(() => {
  setTimeout(() => import_electron11.app.quit(), 1e3);
});
