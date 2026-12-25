/**
 * The modules of Python and Node that God mode's reader of code knows (command-code.ts), and what
 * their calls do. A module or a member that is not in these lists is unknown, and what is unknown
 * is not let through.
 */

export type Op =
  /** Deletes the first argument, for good or to a bin. */
  | 'del'
  | 'bin'
  /** Writes to the first or the second argument. */
  | 'write'
  | 'write2'
  | 'read'
  /** From the first argument to the second. */
  | 'move'
  | 'copy'
  | 'link'
  /** The same for a whole folder with everything in it. */
  | 'copyall'
  /** Packs a folder into the file its first argument names. */
  | 'archive'
  /** Gives the names in a folder, or those that fit a pattern. */
  | 'list'
  | 'glob'
  /** Sends the notes of a program to the file it is given. */
  | 'log'
  /** Reads or writes, as its second argument says. */
  | 'open'
  /** Unpacks the first argument into the second. */
  | 'unpack'
  /** Runs a line, a list of words, a program with its words, or a file. */
  | 'line'
  | 'argv'
  | 'words'
  | 'fork'
  /** Writes a database file. */
  | 'db'
  /** Changes the folder that paths start from. */
  | 'chdir'
  | 'send'
  /** Shows its folder to the network. */
  | 'serve'
  /** Takes in a file that can hold code of its own. */
  | 'pickle'
  /** Loads the module its argument names. */
  | 'load'
  /** Gives back the call it was given, in another shape. */
  | 'wrap';
/** `ok` is harmless; a path or a value may still come from it. */
export type Member = Op | 'ok';

interface Module {
  readonly members: ReadonlyMap<string, Member>;
  /** Members that are not listed are harmless too. */
  readonly open: boolean;
}

const split = (s: string): string[] => s.split(/\s+/).filter((w) => w !== '');
/** `del:rm,rmdir ok:stat`: what each member does. `*` leaves the rest harmless. */
function module(spec: string): Module {
  const members = new Map<string, Member>();
  let open = false;
  let now: Member = 'ok';
  for (const word of split(spec)) {
    if (word === '*') open = true;
    else if (word.endsWith(':')) now = word.slice(0, -1) as Member;
    else members.set(word, now);
  }
  return { members, open };
}
const modules = (list: Readonly<Record<string, string>>): ReadonlyMap<string, Module> => new Map(Object.entries(list).flatMap(([names, spec]) => split(names).map((name) => [name, module(spec)] as const)));

// ---------------------------------------------------------------- Python

export const PY_MODULES = modules({
  [`math cmath decimal fractions numbers random statistics string re difflib textwrap unicodedata stringprep struct datetime zoneinfo calendar collections collections.abc heapq bisect array weakref copy pprint reprlib enum graphlib
    itertools functools errno json json.decoder json.encoder binascii base64 html html.parser html.entities xml xml.etree xml.etree.ElementTree xml.dom xml.dom.minidom xml.sax xml.sax.saxutils shlex fcntl termios tty msvcrt winsound dis cmd hashlib hmac secrets uuid getpass gettext locale argparse optparse getopt curses
    warnings dataclasses contextlib abc atexit traceback typing threading queue concurrent concurrent.futures contextvars time sched selectors select signal platform sysconfig gc ast tokenize token keyword unittest
    unittest.mock ipaddress mimetypes email email.message email.mime email.mime.text email.mime.multipart email.mime.base email.utils email.policy email.parser email.header urllib urllib.parse urllib.error urllib.robotparser http http.cookies colorsys zlib fnmatch filecmp
    stat csv configparser tomllib plistlib tracemalloc faulthandler resource pwd grp ssl cgi quopri uu _thread __future__ tkinter tkinter.ttk tkinter.messagebox tkinter.filedialog turtle graphlib this antigravity`]: '*',
  os: `del: remove unlink rmdir removedirs write: mkdir makedirs truncate chmod chown lchown mkfifo utime setxattr removexattr move: rename renames replace copy: link link: symlink line: system popen startfile words: spawnlp spawnl open: open chdir: chdir fchdir list: listdir scandir walk fwalk
    ok: path environ getenv getenvb environb getcwd getcwdb stat lstat fstat sep altsep linesep pathsep curdir pardir extsep name uname getpid getppid getuid geteuid getgid getegid getlogin cpu_count access F_OK R_OK W_OK X_OK urandom PathLike fspath fsencode fsdecode
    get_terminal_size terminal_size devnull DirEntry stat_result error strerror umask read write close fdopen dup pipe isatty readlink O_RDONLY O_WRONLY O_RDWR O_CREAT O_TRUNC O_APPEND O_EXCL O_NOFOLLOW O_NONBLOCK O_DIRECTORY O_CLOEXEC O_BINARY SEEK_SET SEEK_CUR SEEK_END lseek fsync sync wait waitpid WNOHANG times getloadavg sched_getaffinity
    EX_OK EX_USAGE WIFEXITED WEXITSTATUS get_exec_path supports_follow_symlinks statvfs process_cpu_count abort _exit`,
  'os.path posixpath ntpath': '*',
  glob: 'glob: glob iglob ok: escape has_magic translate',
  shutil: 'del: rmtree move: move copy: copy copy2 copyfile copymode copystat copyall: copytree archive: make_archive write: chown unpack: unpack_archive ok: which disk_usage get_terminal_size copyfileobj ignore_patterns get_archive_formats Error SameFileError',
  subprocess: 'argv: run call check_call check_output Popen line: getoutput getstatusoutput ok: PIPE STDOUT DEVNULL CalledProcessError TimeoutExpired CompletedProcess SubprocessError list2cmdline STARTUPINFO CREATE_NO_WINDOW CREATE_NEW_CONSOLE STARTF_USESHOWWINDOW SW_HIDE',
  sys: `ok: argv exit stdin stdout stderr version version_info platform executable maxsize byteorder getsizeof path getrecursionlimit setrecursionlimit exc_info getdefaultencoding getfilesystemencoding implementation flags hexversion prefix base_prefix exec_prefix float_info int_info hash_info intern
    is_finalizing orig_argv stdlib_module_names builtin_module_names getrefcount getwindowsversion winver warnoptions dont_write_bytecode excepthook displayhook set_int_max_str_digits getswitchinterval setswitchinterval last_value breakpointhook`,
  pathlib: 'ok: Path PurePath PosixPath WindowsPath PurePosixPath PureWindowsPath',
  io: 'open: open FileIO ok: StringIO BytesIO TextIOWrapper BufferedReader BufferedWriter BufferedRandom RawIOBase IOBase TextIOBase BufferedIOBase UnsupportedOperation SEEK_SET SEEK_CUR SEEK_END DEFAULT_BUFFER_SIZE text_encoding',
  codecs: 'open: open ok: encode decode lookup getreader getwriter getencoder getdecoder BOM_UTF8 BOM_UTF16 BOM_UTF16_LE BOM_UTF16_BE iterencode iterdecode register_error strict_errors ignore_errors replace_errors',
  'gzip bz2 lzma': 'open: open GzipFile BZ2File LZMAFile ok: compress decompress BadGzipFile LZMAError BZ2Compressor BZ2Decompressor LZMACompressor LZMADecompressor FORMAT_XZ FORMAT_ALONE FORMAT_AUTO PRESET_EXTREME CHECK_CRC64',
  zipfile: 'open: ZipFile PyZipFile ok: ZIP_DEFLATED ZIP_STORED ZIP_BZIP2 ZIP_LZMA BadZipFile ZipInfo is_zipfile Path LargeZipFile',
  tarfile: 'open: open TarFile ok: TarInfo is_tarfile TarError ReadError data_filter tar_filter FilterError GNU_FORMAT PAX_FORMAT USTAR_FORMAT',
  wave: 'open: open ok: Error Wave_read Wave_write',
  fileinput: 'ok: filename lineno filelineno isfirstline isstdin close',
  linecache: 'ok: getline getlines clearcache checkcache',
  tempfile: 'ok: gettempdir gettempdirb mkdtemp mkstemp mktemp TemporaryDirectory NamedTemporaryFile TemporaryFile SpooledTemporaryFile gettempprefix',
  sqlite3: 'db: connect ok: Row Connection Cursor Error DatabaseError OperationalError IntegrityError ProgrammingError PARSE_DECLTYPES PARSE_COLNAMES register_adapter register_converter sqlite_version sqlite_version_info Binary Date Time Timestamp version complete_statement',
  logging: `write: FileHandler ok: getLogger DEBUG INFO WARNING WARN ERROR CRITICAL FATAL NOTSET debug info warning warn error critical exception log Logger Handler StreamHandler NullHandler Formatter Filter LoggerAdapter LogRecord disable captureWarnings addLevelName getLevelName
    getLevelNamesMapping shutdown root lastResort setLoggerClass getLoggerClass handlers
    log: basicConfig`,
  'logging.handlers': 'write: RotatingFileHandler TimedRotatingFileHandler WatchedFileHandler ok: MemoryHandler QueueHandler QueueListener',
  operator: `ok: itemgetter add sub mul truediv floordiv mod neg pos and_ or_ xor not_ eq ne lt le gt ge contains concat getitem setitem delitem index inv invert lshift rshift pow truth is_ is_not countOf indexOf iadd length_hint matmul`,
  types: 'ok: SimpleNamespace ModuleType MappingProxyType GeneratorType CoroutineType MethodType BuiltinFunctionType NoneType TracebackType FrameType UnionType GenericAlias EllipsisType NotImplementedType DynamicClassAttribute new_class',
  asyncio: `line: create_subprocess_shell words: create_subprocess_exec
    ok: run gather sleep create_task wait wait_for Task Future Queue PriorityQueue LifoQueue QueueEmpty QueueFull Lock Event Condition Semaphore BoundedSemaphore Barrier TimeoutError CancelledError InvalidStateError timeout timeout_at TaskGroup Runner shield as_completed ensure_future to_thread get_event_loop
    get_running_loop new_event_loop set_event_loop current_task all_tasks iscoroutinefunction iscoroutine isfuture run_coroutine_threadsafe open_connection start_server StreamReader StreamWriter IncompleteReadError AbstractEventLoop subprocess FIRST_COMPLETED ALL_COMPLETED FIRST_EXCEPTION Protocol
    set_event_loop_policy WindowsSelectorEventLoopPolicy WindowsProactorEventLoopPolicy DefaultEventLoopPolicy Handle TimerHandle eager_task_factory`,
  'asyncio.subprocess': 'ok: PIPE STDOUT DEVNULL Process',
  multiprocessing: 'ok: Process Pool Queue JoinableQueue SimpleQueue Pipe Manager Lock RLock Event Semaphore Condition Barrier Value Array cpu_count current_process active_children freeze_support set_start_method get_context get_start_method TimeoutError parent_process pool shared_memory',
  'multiprocessing.pool multiprocessing.shared_memory': 'ok: ThreadPool Pool AsyncResult SharedMemory ShareableList',
  inspect: `ok: signature Signature Parameter getdoc cleandoc getsource getsourcefile getsourcelines getfile isfunction ismethod isclass ismodule isbuiltin iscoroutine iscoroutinefunction isgenerator isgeneratorfunction isasyncgenfunction isawaitable isabstract isroutine getmro getfullargspec BoundArguments
    unwrap get_annotations`,
  'importlib importlib.metadata importlib.resources': 'ok: metadata resources version PackageNotFoundError distribution distributions entry_points files as_file read_text read_binary',
  'importlib.util': 'ok: find_spec',
  timeit: 'ok: default_timer',
  pickle: 'pickle: load ok: dump dumps HIGHEST_PROTOCOL DEFAULT_PROTOCOL PickleError PicklingError UnpicklingError',
  marshal: 'ok: dump dumps',
  webbrowser: 'ok: open open_new open_new_tab Error',
  pty: 'argv: spawn',
  'distutils.dir_util': 'del: remove_tree write: mkpath copyall: copy_tree',
  'distutils.file_util': 'copy: copy_file move: move_file',
  'distutils.version': 'ok: LooseVersion StrictVersion Version',
  pkgutil: 'ok: get_data iter_modules',
  doctest: 'ok: testmod run_docstring_examples ELLIPSIS NORMALIZE_WHITESPACE DocTestSuite DocTestParser',
  'http.server': 'serve: SimpleHTTPRequestHandler ok: HTTPServer ThreadingHTTPServer BaseHTTPRequestHandler',
  socketserver: '*',
  'http.client http.cookiejar socket urllib.request': `send: HTTPConnection HTTPSConnection create_connection urlopen ok: socket AF_INET AF_INET6 AF_UNIX SOCK_STREAM SOCK_DGRAM SOL_SOCKET SO_REUSEADDR SO_BROADCAST SO_KEEPALIVE IPPROTO_TCP TCP_NODELAY SHUT_RDWR SHUT_WR SHUT_RD gethostname getfqdn gethostbyname
    gethostbyaddr getaddrinfo timeout error gaierror herror inet_aton inet_ntoa inet_pton inet_ntop setdefaulttimeout getdefaulttimeout create_server has_ipv6 INADDR_ANY IPPROTO_UDP IPPROTO_IPV6 IPV6_V6ONLY Request HTTPError URLError build_opener install_opener HTTPCookieProcessor ProxyHandler
    HTTPHandler HTTPSHandler HTTPRedirectHandler CookieJar DefaultCookiePolicy responses HTTPException HTTPResponse IncompleteRead RemoteDisconnected OK pathname2url url2pathname quote unquote parse_http_list getproxies`,
  // Other people's modules that start or write something under a plain name.
  send2trash: 'bin: send2trash',
  torch: 'write2: save pickle: load *',
  joblib: 'write2: dump pickle: load ok: Parallel delayed Memory cpu_count',
  numpy: '*',
  cv2: 'write: imwrite *',
  soundfile: 'write: write *',
  dotenv: 'ok: load_dotenv dotenv_values find_dotenv',
});

/** Modules by which others are reached; none of them is a member of a harmless one. */
export const PY_DOORS = /^(os|sys|subprocess|shutil|builtins|importlib|io|pathlib|posix|nt|posixpath|ntpath|imp|runpy|ctypes|pickle|marshal|code|pty|tempfile|socket|multiprocessing|asyncio|inspect|types|pkgutil|gc|modules|linecache|tokenize|platform|codecs|warnings|threading|sysconfig)$/;

/** Packages that compute, draw, serve or test: what they write and start is named by the calls read elsewhere. */
export const PY_PACKAGES = new Set(
  split(`numpy pandas matplotlib mpl_toolkits scipy sklearn seaborn plotly bokeh altair statsmodels sympy networkx polars pyarrow duckdb numba xarray dask torch torchvision torchaudio tensorflow keras jax flax transformers datasets tokenizers accelerate diffusers
    sentence_transformers huggingface_hub safetensors einops xgboost lightgbm catboost nltk spacy gensim cv2 PIL imageio skimage soundfile librosa pydub requests httpx aiohttp urllib3 websockets websocket flask flask_cors flask_sqlalchemy flask_login flask_migrate fastapi starlette uvicorn gunicorn hypercorn sanic
    tornado bottle django rest_framework pydantic pydantic_settings pydantic_core sqlalchemy sqlmodel alembic peewee psycopg psycopg2 pymysql MySQLdb mysql asyncpg aiosqlite pymongo motor redis elasticsearch celery kombu rq pika kafka pytest pytest_asyncio _pytest hypothesis faker factory freezegun responses
    respx vcr moto click typer rich tqdm yaml toml tomli tomli_w tomlkit jinja2 markupsafe mako markdown markdown2 mistune bs4 lxml html5lib cssselect attr attrs cattrs marshmallow dateutil pytz tzdata simplejson orjson ujson msgpack loguru structlog dotenv colorama termcolor tabulate prettytable openpyxl xlsxwriter
    xlrd docx pptx pypdf PyPDF2 pdfplumber reportlab fitz selenium scrapy feedparser openai anthropic tiktoken langchain langchain_core langchain_openai langchain_community llama_index cohere boto3 botocore google azure stripe twilio sendgrid slack_sdk telegram discord tweepy jwt passlib bcrypt cryptography nacl certifi charset_normalizer chardet
    idna packaging typing_extensions mypy_extensions zstandard brotli lz4 more_itertools toolz cytoolz pendulum arrow humanize regex rapidfuzz Levenshtein emoji unidecode slugify validators email_validator phonenumbers shapely geopandas folium pyproj streamlit gradio dash nicegui textual
    prompt_toolkit pygments pyparsing lark ply cachetools diskcache joblib psutil watchdog schedule apscheduler tenacity backoff ratelimit prometheus_client opentelemetry sentry_sdk pygame qrcode barcode wordcloud pycountry babel grpc grpc_status graphql strawberry ariadne mcp zmq serial pyautogui send2trash setproctitle
    exifread mutagen eyed3 mido ortools pulp cvxpy gym gymnasium stable_baselines3 ray optuna wandb mlflow tensorboard onnx onnxruntime nibabel pydicom astropy Bio rdkit yfinance ccxt ta talib backtrader`),
);
/** Packages made to start programs or reach other computers. */
export const PY_POWERS = /^(paramiko|fabric|fabric2|invoke|sh|pexpect|ptyprocess|plumbum|delegator|dill|cloudpickle|cffi|win32\w*|winreg|_winreg|_winapi|pywintypes|wmi|cppyy|pyautoit|ansible|scp|asyncssh|telnetlib|telnetlib3|ftplib|smtplib|pwn|nox|doit|pip|setuptools|pkg_resources|IPython|ipykernel|nbconvert|execnet|docker|kubernetes)$/;

/** The rest of what comes with Python: it runs, loads or sends in ways that are not followed. A name that starts with `_` belongs here too. */
export const PY_OTHERS = new Set(
  split(`aifc annotationlib asynchat asyncore audioop bdb binhex cProfile cgitb chunk codeop compileall compression copyreg crypt dbm encodings ensurepip formatter genericpath idlelib imaplib
    imghdr lib2to3 macpath mailbox mmap modulefinder msilib netrc nis nntplib nturl2path opcode ossaudiodev parser pdb pickletools pipes poplib profile pstats py_compile pyclbr pydoc pydoc_data
    pyexpat readline rlcompleter shelve site smtpd sndhdr spwd sre_compile sre_constants sre_parse sunau symbol symtable syslog tabnanny trace turtledemo venv wsgiref xdrlib
    xmlrpc zipapp zipimport`),
);

/** Python's own calls that show or compute. */
export const PY_CALLS = new Set(
  split(`abs aiter all any anext ascii bin bool bytearray bytes callable chr classmethod complex dict dir divmod enumerate filter float format frozenset hasattr hash help hex id input int isinstance issubclass iter len list map max memoryview min next object oct ord pow print property range repr
    reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip delattr getattr open exit quit copyright credits license NotImplemented Ellipsis reveal_type
    ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError BrokenPipeError BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError ConnectionRefusedError
    ConnectionResetError DeprecationWarning EOFError EncodingWarning EnvironmentError Exception ExceptionGroup FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit ImportError ImportWarning
    IndentationError IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotADirectoryError NotImplementedError OSError OverflowError
    PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError RecursionError ReferenceError ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning
    SystemError SystemExit TabError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning ZeroDivisionError
    _IncompleteInputError IOError WindowsError`),
);
export const PY_HIDES = /^(exec|eval|compile|__import__|globals|locals|breakpoint|execfile|__builtins__|__loader__|__spec__|__build_class__|reload)$/;
/** Names with two underscores that say something about a thing and lead nowhere. */
export const PY_DUNDER = new Set(
  split(`__name__ __qualname__ __class__ __dir__ __bytes__ __or__ __ior__ __getstate__ __setstate__ __doc__ __init__ __file__ __version__ __author__ __all__ __path__ __package__ __dict__ __str__ __repr__ __len__ __enter__ __exit__ __aenter__ __aexit__ __call__ __eq__ __ne__ __lt__ __le__ __gt__ __ge__ __hash__ __bool__ __new__ __post_init__ __setattr__ __getattr__ __delattr__
    __getitem__ __setitem__ __delitem__ __contains__ __iter__ __next__ __aiter__ __anext__ __await__ __add__ __radd__ __iadd__ __sub__ __mul__ __truediv__ __floordiv__ __mod__ __neg__ __and__ __or__ __xor__ __int__ __float__ __format__ __members__ __annotations__ __module__ __slots__ __table__ __tablename__
    __table_args__ __mapper_args__ __fields__ __get__ __set__ __set_name__ __init_subclass__ __class_getitem__ __del__ __copy__ __deepcopy__ __sizeof__ __index__ __abs__ __pow__ __main__ __traceback__ __cause__ __context__ __notes__ __args__ __origin__ __wrapped__ __license__ __title__ __email__ __copyright__
    __missing__ __match_args__ __matmul__ __rmul__ __rsub__ __rtruediv__ __isub__ __imul__ __lshift__ __rshift__ __invert__ __pos__ __round__ __reversed__ __debug__`),
);
/** On a thing nobody followed: these start or hide something, whatever it is. */
export const PY_STRANGE =
  /^(system|popen\w*|spawn[lv]\w*|spawn|exec[lv]p?e?|posix_spawnp?|fork|forkpty|check_output|check_call|getoutput|getstatusoutput|create_subprocess_\w+|subprocess_\w+|run_module|run_path|import_module|load_module|exec_module|find_module|load_dynamic|CDLL|WinDLL|PyDLL|LoadLibrary|FunctionType|CodeType|rmtree|removedirs|remove_tree|methodcaller|attrgetter|runcode|runsource|runctx|interact|set_trace|_os|_sys|_shutil|_subprocess)$/;

// ---------------------------------------------------------------- Node

const FS = `del: rm rmSync rmdir rmdirSync unlink unlinkSync remove removeSync emptyDir emptyDirSync
  write: writeFile writeFileSync appendFile appendFileSync createWriteStream WriteStream mkdir mkdirSync mkdtemp mkdtempSync mkdtempDisposable mkdtempDisposableSync truncate truncateSync chmod chmodSync chown chownSync lchown lchownSync lchmod lchmodSync utimes utimesSync lutimes lutimesSync
  outputFile outputFileSync outputJson outputJsonSync outputJSON outputJSONSync writeJson writeJsonSync writeJSON writeJSONSync ensureDir ensureDirSync ensureFile ensureFileSync mkdirp mkdirpSync mkdirs mkdirsSync createFile createFileSync
  read: readFile readFileSync createReadStream ReadStream openAsBlob readJson readJsonSync readJSON readJSONSync
  move: rename renameSync move moveSync copy: copyFile copyFileSync copyall: cp cpSync copy copySync link linkSync link: symlink symlinkSync ensureSymlink ensureSymlinkSync ensureLink ensureLinkSync open: open openSync list: readdir readdirSync opendir opendirSync glob: glob globSync
  ok: promises constants existsSync exists access accessSync stat statSync lstat lstatSync fstat fstatSync statfs statfsSync readlink readlinkSync realpath realpathSync watch watchFile unwatchFile close closeSync read readSync readv readvSync write writeSync
  writev writevSync fsync fsyncSync fdatasync fdatasyncSync ftruncate ftruncateSync fchmod fchmodSync futimes futimesSync pathExists pathExistsSync F_OK R_OK W_OK X_OK Stats Dirent Dir PathLike FSWatcher StatWatcher BigIntStats Mode PathOrFileDescriptor MakeDirectoryOptions FileHandle`;
export const JS_MODULES = modules({
  fs: FS,
  child_process: 'line: exec execSync words: spawn spawnSync execFile execFileSync fork: fork ok: ChildProcess SpawnOptions ExecException ChildProcessWithoutNullStreams SpawnSyncReturns ExecSyncOptions StdioOptions',
  'cross-spawn execa': 'words: self sync spawn execa execaSync line: execaCommand execaCommandSync ok: ExecaError Options',
  'path path/posix path/win32 url events stream stream/promises stream/web stream/consumers assert assert/strict crypto buffer querystring string_decoder timers timers/promises perf_hooks readline readline/promises tty zlib punycode async_hooks diagnostics_channel test test/reporters constants dns dns/promises os util/types domain':
    '*',
  util: 'wrap: promisify callbackify deprecate ok: inspect format formatWithOptions types isDeepStrictEqual parseArgs styleText stripVTControlCharacters TextEncoder TextDecoder debuglog inherits aborted toUSVString MIMEType getSystemErrorName isArray debug parseEnv',
  http: 'send: request ok: createServer get Server Agent globalAgent METHODS STATUS_CODES IncomingMessage ServerResponse ClientRequest OutgoingMessage RequestOptions maxHeaderSize validateHeaderName validateHeaderValue',
  https: 'send: request ok: createServer get Server Agent globalAgent RequestOptions',
  http2: 'send: connect ok: createServer createSecureServer constants Http2ServerRequest Http2ServerResponse',
  'net tls': 'send: connect createConnection Socket ok: createServer Server isIP isIPv4 isIPv6 createSecureContext TLSSocket AddressInfo BlockList SocketAddress rootCertificates',
  dgram: 'send: createSocket ok: Socket',
  sqlite: 'db: DatabaseSync ok: StatementSync constants',
  process: `load: getBuiltinModule ok: exit argv argv0 execPath execArgv env cwd stdout stderr stdin on once off emit addListener removeListener removeAllListeners listeners listenerCount setMaxListeners nextTick hrtime uptime memoryUsage cpuUsage resourceUsage version versions platform arch pid ppid title exitCode release features
    config emitWarning getuid geteuid getgid getegid allowedNodeEnvironmentFlags noDeprecation throwDeprecation traceDeprecation constrainedMemory availableMemory send connected disconnect channel abort loadEnvFile sourceMapsEnabled setSourceMapsEnabled setUncaughtExceptionCaptureCallback report browser type client server`,
  globalThis: '*',
  Reflect: 'ok: ownKeys has getPrototypeOf getOwnPropertyDescriptor defineProperty deleteProperty set defineMetadata getMetadata hasMetadata getOwnMetadata isExtensible preventExtensions',
  Deno: `del: remove removeSync write: writeTextFile writeTextFileSync writeFile writeFileSync mkdir mkdirSync create createSync truncate truncateSync chmod chmodSync chown chownSync move: rename renameSync copy: copyFile copyFileSync link linkSync link: symlink symlinkSync read: readTextFile readTextFileSync readFile readFileSync list: readDir readDirSync
    ok: args env exit cwd stat statSync lstat lstatSync build version test bench serve listen stdin stdout stderr errors realPath realPathSync hostname osRelease pid ppid inspect makeTempDir makeTempDirSync makeTempFile makeTempFileSync isatty consoleSize mainModule addSignalListener memoryUsage`,
  Bun: 'write: write read: file ok: serve argv env version hash password sleep sleepSync gzipSync gunzipSync deflateSync inflateSync escapeHTML main revision which stringWidth fileURLToPath pathToFileURL resolveSync inspect deepEquals nanoseconds peek color semver TOML',
  rimraf: 'del: self rimraf rimrafSync sync native nativeSync manual manualSync windows windowsSync posix posixSync moveRemove moveRemoveSync',
  'del trash-cli': 'del: self deleteAsync deleteSync sync',
  trash: 'bin: self',
  'mkdirp make-dir': 'write: self sync mkdirp mkdirpSync makeDirectory makeDirectorySync native nativeSync manual manualSync',
  dotenv: 'ok: config parse populate expand self',
});
/** A module under more than one name. */
export function nodeModule(name: string): string {
  const plain = name.replace(/^node:/, '');
  return /^(fs\/promises|fs-extra|fs-extra\/esm|graceful-fs|original-fs)$/.test(plain) ? 'fs' : plain === 'dotenv/config' ? 'dotenv' : plain;
}
/** Every module Node has of its own: one that is not above is not known. */
export const isNodeModule = (name: string): boolean => /^(node|bun|deno):/.test(name) || /^(vm|worker_threads|cluster|repl|inspector|module|v8|wasi|trace_events|sys|sea|child_process|bun|_\w+)(\/|$)/.test(name);

/** `x/.+` stands for everything under x, `.+-x` for every name with that end. */
const JS_LISTED = split(
  `express body-parser cors helmet morgan compression cookie-parser express-session express-validator express-rate-limit multer koa koa-router @koa/.+ fastify @fastify/.+ hono @hono/.+ next next/.+ nuxt react react/.+ react-dom react-dom/.+ react-router react-router-dom vue vue-router pinia vuex svelte svelte/.+ @sveltejs/.+ solid-js preact
    @angular/.+ @nestjs/.+ rxjs rxjs/.+ reflect-metadata class-validator class-transformer axios node-fetch undici got ky superagent supertest ws socket.io socket.io-client graphql graphql-.+ @apollo/.+ lodash lodash/.+ lodash-es underscore ramda date-fns date-fns/.+ dayjs dayjs/.+ moment luxon zod zod/.+ joi yup ajv ajv-formats
    uuid nanoid bcrypt bcryptjs jsonwebtoken jose passport passport-.+ pg pg-.+ postgres mysql mysql2 mysql2/.+ sqlite3 better-sqlite3 mongodb mongoose redis ioredis knex sequelize typeorm drizzle-orm drizzle-orm/.+ @prisma/client kysely bullmq amqplib kafkajs winston pino pino-pretty debug chalk kleur picocolors ansi-colors ora commander yargs yargs/.+
    minimist meow inquirer @inquirer/.+ prompts cac glob fast-glob globby tinyglobby picomatch micromatch minimatch chokidar js-yaml yaml toml @iarna/toml smol-toml ini json5 csv-parse csv-parse/.+ csv-stringify csv-stringify/.+ papaparse xlsx exceljs cheerio jsdom marked markdown-it remark remark-.+ rehype rehype-.+ unified gray-matter highlight.js prismjs shiki
    sharp jimp pngjs pdf-lib pdfkit pdf-parse qrcode three d3 d3-.+ chart.js echarts typescript vite vite/.+ @vitejs/.+ rollup rollup-.+ @rollup/.+ esbuild webpack webpack/.+ .+-webpack-plugin .+-loader postcss postcss-.+ autoprefixer tailwindcss tailwindcss/.+ @tailwindcss/.+ sass eslint eslint-.+ @eslint/.+ typescript-eslint @typescript-eslint/.+ prettier prettier-.+ globals
    vitest vitest/.+ @vitest/.+ jest @jest/.+ jest-.+ ts-jest mocha chai sinon @testing-library/.+ playwright playwright/.+ @playwright/test playwright-core puppeteer puppeteer-core cypress msw msw/.+ nock tslib core-js core-js/.+ regenerator-runtime @babel/.+ immer zustand zustand/.+ jotai redux @reduxjs/toolkit react-redux swr @tanstack/.+ @radix-ui/.+ @mui/.+ @emotion/.+
    styled-components clsx classnames tailwind-merge class-variance-authority lucide-react react-icons react-icons/.+ framer-motion motion motion/.+ openai @anthropic-ai/sdk @google/genai @google/generative-ai ai @ai-sdk/.+ langchain langchain/.+ @langchain/.+ @modelcontextprotocol/.+ stripe @aws-sdk/.+ @azure/.+ @google-cloud/.+ firebase firebase/.+ firebase-admin firebase-admin/.+ @supabase/.+ resend
    electron semver mime mime-types qs query-string form-data busboy iconv-lite he entities validator handlebars ejs pug mustache nunjucks p-limit p-map p-queue p-retry async eventemitter3 mitt bluebird deepmerge fast-deep-equal object-hash bytes ms pretty-bytes figlet cli-table3 boxen astro astro/.+ @astrojs/.+ @types/.+ @playwright/.+ workbox-.+ vite-.+ @sentry/.+ http-proxy http-proxy-middleware serve-static
    finalhandler node-cron croner cron bun:test bun:sqlite`,
);
const JS_EXACT = new Set(JS_LISTED.filter((p) => !p.includes('.+')));
const JS_STARTS = JS_LISTED.filter((p) => p.endsWith('.+')).map((p) => p.slice(0, -2));
const JS_ENDS = JS_LISTED.filter((p) => p.startsWith('.+')).map((p) => p.slice(2));
/** Packages that compute, draw, serve or test. */
export const isPlainPackage = (name: string): boolean => JS_EXACT.has(name) || JS_STARTS.some((p) => name.startsWith(p) && name.length > p.length) || JS_ENDS.some((p) => name.endsWith(p));

/** Packages made to start programs or reach other computers. */
export const JS_POWERS = /^(shelljs|zx|node-pty|@lydell\/node-pty|@homebridge\/node-pty.*|ssh2|ssh2-sftp-client|node-ssh|simple-ssh|ftp|basic-ftp|nodemailer|vm2|isolated-vm|ffi-napi|ref-napi|koffi|spawn-command|command-exists|child-process-promise|npm-run|node-cmd|sudo-prompt|open|opn|node-windows|winreg|regedit|dockerode|simple-git|node-notifier|node-gyp|npm|pkg|systeminformation|nodegit|isomorphic-git|jiti|tsx|ts-node|esbuild-register|import-fresh|proxyquire|rewire|requireindex|require-from-string|eval|safe-eval|vm-browserify|bun:ffi|bun:jsc)(\/|$)/;

export const JS_CALLS = new Set(
  split(`console Math JSON Object Array String Number Boolean Symbol BigInt Date RegExp Map Set WeakMap WeakSet WeakRef FinalizationRegistry Promise Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI escape
    unescape setTimeout clearTimeout setInterval clearInterval setImmediate clearImmediate queueMicrotask structuredClone fetch URL URLSearchParams URLPattern AbortController AbortSignal TextEncoder TextDecoder Headers Request Response FormData Blob File FileReader Event EventTarget CustomEvent MessageChannel MessagePort
    MessageEvent BroadcastChannel WebSocket EventSource Buffer Intl Proxy ArrayBuffer SharedArrayBuffer DataView Uint8Array Uint8ClampedArray Uint16Array Uint32Array Int8Array Int16Array Int32Array Float32Array Float64Array BigInt64Array BigUint64Array Atomics performance crypto btoa atob document window self navigator location
    history localStorage sessionStorage indexedDB alert confirm prompt requestAnimationFrame cancelAnimationFrame requestIdleCallback IntersectionObserver ResizeObserver MutationObserver HTMLElement Element Node customElements getComputedStyle matchMedia Image Audio DOMParser XMLHttpRequest ReadableStream WritableStream TransformStream
    CompressionStream DecompressionStream describe it test expect vi vitest jest beforeAll afterAll beforeEach afterEach before after suite context specify assert $ jQuery gc super import require defineProps defineEmits defineExpose definePageMeta defineNuxtConfig defineEventHandler useState useFetch Iterator exports arguments`),
);
export const JS_HIDES = /^(eval|Function|execScript|importScripts|WebAssembly|Worker|SharedWorker|AsyncFunction|GeneratorFunction|ShadowRealm)$/;
export const JS_STRANGE =
  /^(constructor|__proto__|__defineGetter__|__lookupGetter__|mainModule|binding|_linkedBinding|dlopen|getBuiltinModule|createRequire|_load|_compile|_extensions|runInContext|runInNewContext|runInThisContext|compileFunction|execSync|execFile|execFileSync|spawn|spawnSync|execve|rmSync|rmdirSync|unlinkSync|removeSync|emptyDirSync|writeFileSync|appendFileSync|renameSync|cpSync|copyFileSync|symlinkSync|callee|caller)$/;
