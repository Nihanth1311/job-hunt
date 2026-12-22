import "server-only";
// The companies whose own careers sites we read. Check that an entry returns jobs in India
// before adding it (Settings → Companies shows any that stop answering). `key` depends on the platform:
//   workday          "tenant|wdN|Site"   from https://tenant.wdN.myworkdayjobs.com/Site
//   oracle           "host|SiteNumber"   Oracle Recruiting Cloud (…oraclecloud.com)
//   eightfold        "host|domain"       Eightfold careers sites
//   smartrecruiters  company id          jobs.smartrecruiters.com/<id>
//   greenhouse/lever/ashby  board slug   e.g. jobs.lever.co/<slug>
//   phenom / talentbrew / successfactors  host   the careers site's own address, e.g. careers.cisco.com
//   eightfold-old    "host|domain"       Eightfold sites that only answer at the older address
//   amazon, google, apple, ibm, deshaw, atlassian  ""   their own sites
//
// Not here, because their sites turn away automated reading or need a login for it: Meta, Uber,
// LinkedIn, Flipkart, AMD. Their jobs come through Google Jobs.

export type Platform =
  | "workday"
  | "amazon"
  | "google"
  | "oracle"
  | "eightfold"
  | "eightfold-old"
  | "smartrecruiters"
  | "greenhouse"
  | "lever"
  | "ashby"
  | "phenom"
  | "talentbrew"
  | "successfactors"
  | "apple"
  | "ibm"
  | "deshaw"
  | "atlassian";

export const SECTORS = [
  "Big Tech",
  "Software & Cloud",
  "Chips & Hardware",
  "Banks & Finance",
  "Trading & Hedge Funds",
  "Payments & Fintech",
  "Indian product companies",
  "Travel, Retail & Media",
  "Consulting",
  "Industry & Healthcare",
] as const;
export type Sector = (typeof SECTORS)[number];

export interface Company {
  id: string;
  name: string;
  sector: Sector;
  platform: Platform;
  key: string;
}

const c = (id: string, name: string, sector: Sector, platform: Platform, key = ""): Company => ({ id, name, sector, platform, key });

export const COMPANIES: Company[] = [
  // Big Tech
  c("google", "Google", "Big Tech", "google"),
  c("amazon", "Amazon", "Big Tech", "amazon"),
  c("microsoft", "Microsoft", "Big Tech", "eightfold", "apply.careers.microsoft.com|microsoft.com"),
  c("oracle", "Oracle", "Big Tech", "oracle", "eeho.fa.us2.oraclecloud.com|CX_45001"),
  c("salesforce", "Salesforce", "Big Tech", "workday", "salesforce|wd12|External_Career_Site"),
  c("adobe", "Adobe", "Big Tech", "workday", "adobe|wd5|external_experienced"),
  c("nvidia", "NVIDIA", "Big Tech", "workday", "nvidia|wd5|NVIDIAExternalCareerSite"),
  c("openai", "OpenAI", "Big Tech", "ashby", "openai"),
  c("apple", "Apple", "Big Tech", "apple"),
  c("ibm", "IBM", "Big Tech", "ibm"),
  c("cisco", "Cisco", "Big Tech", "phenom", "careers.cisco.com"),
  c("dell", "Dell", "Big Tech", "oracle", "iawmqy.fa.ocs.oraclecloud.com|CX_1"),
  c("sap", "SAP", "Big Tech", "successfactors", "careers.sap.com"),
  c("netflix", "Netflix", "Big Tech", "eightfold-old", "explore.jobs.netflix.net|netflix.com"),
  c("samsung", "Samsung", "Big Tech", "workday", "sec|wd3|Samsung_Careers"),
  c("anthropic", "Anthropic", "Big Tech", "greenhouse", "anthropic"),

  // Software & Cloud
  c("servicenow", "ServiceNow", "Software & Cloud", "smartrecruiters", "ServiceNow"),
  c("workday", "Workday", "Software & Cloud", "workday", "workday|wd5|Workday"),
  c("autodesk", "Autodesk", "Software & Cloud", "workday", "autodesk|wd1|Ext"),
  c("paloalto", "Palo Alto Networks", "Software & Cloud", "workday", "paloaltonetworks|wd5|panwexternalcareers"),
  c("databricks", "Databricks", "Software & Cloud", "greenhouse", "databricks"),
  c("snowflake", "Snowflake", "Software & Cloud", "ashby", "snowflake"),
  c("mongodb", "MongoDB", "Software & Cloud", "greenhouse", "mongodb"),
  c("okta", "Okta", "Software & Cloud", "greenhouse", "okta"),
  c("zscaler", "Zscaler", "Software & Cloud", "greenhouse", "zscaler"),
  c("purestorage", "Pure Storage", "Software & Cloud", "greenhouse", "purestorage"),
  c("rubrik", "Rubrik", "Software & Cloud", "greenhouse", "rubrik"),
  c("gitlab", "GitLab", "Software & Cloud", "greenhouse", "gitlab"),
  c("elastic", "Elastic", "Software & Cloud", "greenhouse", "elastic"),
  c("datadog", "Datadog", "Software & Cloud", "greenhouse", "datadog"),
  c("newrelic", "New Relic", "Software & Cloud", "greenhouse", "newrelic"),
  c("twilio", "Twilio", "Software & Cloud", "greenhouse", "twilio"),
  c("druva", "Druva", "Software & Cloud", "greenhouse", "druva"),
  c("highradius", "HighRadius", "Software & Cloud", "greenhouse", "highradius"),
  c("toast", "Toast", "Software & Cloud", "greenhouse", "toast"),
  c("samsara", "Samsara", "Software & Cloud", "greenhouse", "samsara"),
  c("notion", "Notion", "Software & Cloud", "ashby", "notion"),
  c("atlan", "Atlan", "Software & Cloud", "ashby", "atlan"),
  c("freshworks", "Freshworks", "Software & Cloud", "smartrecruiters", "Freshworks"),
  c("atlassian", "Atlassian", "Software & Cloud", "atlassian"),
  c("intuit", "Intuit", "Software & Cloud", "talentbrew", "jobs.intuit.com"),
  c("netapp", "NetApp", "Software & Cloud", "talentbrew", "careers.netapp.com"),
  c("commvault", "Commvault", "Software & Cloud", "greenhouse", "commvault"),
  c("netskope", "Netskope", "Software & Cloud", "greenhouse", "netskope"),
  c("fortinet", "Fortinet", "Software & Cloud", "oracle", "edel.fa.us2.oraclecloud.com|CX"),
  c("sophos", "Sophos", "Software & Cloud", "ashby", "sophos"),
  c("saviynt", "Saviynt", "Software & Cloud", "lever", "saviynt"),
  c("delinea", "Delinea", "Software & Cloud", "ashby", "delinea"),
  c("celonis", "Celonis", "Software & Cloud", "greenhouse", "celonis"),
  c("uipath", "UiPath", "Software & Cloud", "ashby", "uipath"),
  c("appian", "Appian", "Software & Cloud", "greenhouse", "appian"),
  c("anaplan", "Anaplan", "Software & Cloud", "greenhouse", "anaplan"),
  c("coupa", "Coupa", "Software & Cloud", "lever", "coupa"),
  c("zuora", "Zuora", "Software & Cloud", "greenhouse", "zuora"),
  c("alteryx", "Alteryx", "Software & Cloud", "workday", "alteryx|wd108|AlteryxCareers"),
  c("fivetran", "Fivetran", "Software & Cloud", "greenhouse", "fivetran"),
  c("yugabyte", "YugabyteDB", "Software & Cloud", "greenhouse", "yugabyte"),
  c("singlestore", "SingleStore", "Software & Cloud", "greenhouse", "singlestore"),
  c("clickhouse", "ClickHouse", "Software & Cloud", "ashby", "clickhouse"),
  c("redis", "Redis", "Software & Cloud", "ashby", "redis"),
  c("starburst", "Starburst", "Software & Cloud", "greenhouse", "starburst"),
  c("sumologic", "Sumo Logic", "Software & Cloud", "greenhouse", "sumologic"),
  c("jfrog", "JFrog", "Software & Cloud", "greenhouse", "jfrog"),
  c("sonatype", "Sonatype", "Software & Cloud", "lever", "sonatype"),
  c("glean", "Glean", "Software & Cloud", "greenhouse", "gleanwork"),
  c("alphasense", "AlphaSense", "Software & Cloud", "greenhouse", "alphasense"),
  c("servicetitan", "ServiceTitan", "Software & Cloud", "ashby", "servicetitan"),
  c("veeva", "Veeva", "Software & Cloud", "lever", "veeva"),
  c("nice", "NICE", "Software & Cloud", "greenhouse", "nice"),
  c("five9", "Five9", "Software & Cloud", "greenhouse", "five9"),
  c("verint", "Verint", "Software & Cloud", "ashby", "verint"),
  c("pubmatic", "PubMatic", "Software & Cloud", "greenhouse", "pubmatic"),
  c("zetaglobal", "Zeta Global", "Software & Cloud", "greenhouse", "zetaglobal"),
  c("yext", "Yext", "Software & Cloud", "greenhouse", "yext"),
  c("signoz", "SigNoz", "Software & Cloud", "ashby", "signoz"),
  c("redhat", "Red Hat", "Software & Cloud", "workday", "redhat|wd5|Jobs"),
  c("crowdstrike", "CrowdStrike", "Software & Cloud", "workday", "crowdstrike|wd5|crowdstrikecareers"),
  c("qualys", "Qualys", "Software & Cloud", "workday", "qualys|wd5|Careers"),
  c("postman", "Postman", "Software & Cloud", "workday", "postman|wd108|careers"),
  c("equinix", "Equinix", "Software & Cloud", "workday", "equinix|wd1|External"),
  c("guidewire", "Guidewire", "Software & Cloud", "workday", "guidewire|wd5|external"),
  c("f5", "F5", "Software & Cloud", "workday", "ffive|wd5|f5jobs"),
  c("sprinklr", "Sprinklr", "Software & Cloud", "workday", "sprinklr|wd1|careers"),
  c("ptc", "PTC", "Software & Cloud", "workday", "ptc|wd1|PTC"),

  // Chips & Hardware
  c("qualcomm", "Qualcomm", "Chips & Hardware", "eightfold", "careers.qualcomm.com|qualcomm.com"),
  c("intel", "Intel", "Chips & Hardware", "workday", "intel|wd1|External"),
  c("micron", "Micron", "Chips & Hardware", "workday", "micron|wd1|External"),
  c("broadcom", "Broadcom", "Chips & Hardware", "workday", "broadcom|wd1|External_Career"),
  c("amat", "Applied Materials", "Chips & Hardware", "workday", "amat|wd1|External"),
  c("kla", "KLA", "Chips & Hardware", "workday", "kla|wd1|Search"),
  c("hp", "HP", "Chips & Hardware", "workday", "hp|wd5|ExternalCareerSite"),
  c("hpe", "Hewlett Packard Enterprise", "Chips & Hardware", "workday", "hpe|wd5|ACJobSite"),
  c("bosch", "Bosch", "Chips & Hardware", "smartrecruiters", "BoschGroup"),
  c("texasinstruments", "Texas Instruments", "Chips & Hardware", "oracle", "edbz.fa.us2.oraclecloud.com|CX"),
  c("arm", "Arm", "Chips & Hardware", "talentbrew", "careers.arm.com"),
  c("synopsys", "Synopsys", "Chips & Hardware", "talentbrew", "careers.synopsys.com"),
  c("analogdevices", "Analog Devices", "Chips & Hardware", "workday", "analogdevices|wd1|External"),
  c("infineon", "Infineon", "Chips & Hardware", "eightfold", "jobs.infineon.com|infineon.com"),
  c("stmicro", "STMicroelectronics", "Chips & Hardware", "eightfold", "stmicroelectronics.eightfold.ai|stmicroelectronics.com"),
  c("onsemi", "onsemi", "Chips & Hardware", "oracle", "hctz.fa.us2.oraclecloud.com|CX_1"),
  c("lamresearch", "Lam Research", "Chips & Hardware", "eightfold", "careers.lamresearch.com|lamresearch.com"),
  c("arista", "Arista Networks", "Chips & Hardware", "smartrecruiters", "aristanetworks"),
  c("extreme", "Extreme Networks", "Chips & Hardware", "lever", "extremenetworks"),
  c("nokia", "Nokia", "Chips & Hardware", "oracle", "fa-evmr-saasfaprod1.fa.ocs.oraclecloud.com|CX_1"),
  c("ericsson", "Ericsson", "Chips & Hardware", "eightfold", "jobs.ericsson.com|ericsson.com"),
  c("cerebras", "Cerebras", "Chips & Hardware", "ashby", "cerebras"),
  c("tenstorrent", "Tenstorrent", "Chips & Hardware", "greenhouse", "tenstorrent"),
  c("dolby", "Dolby", "Chips & Hardware", "eightfold", "jobs.dolby.com|dolby.com"),
  c("marvell", "Marvell", "Chips & Hardware", "workday", "marvell|wd1|MarvellCareers"),
  c("cadence", "Cadence", "Chips & Hardware", "workday", "cadence|wd1|External_Careers"),
  c("nxp", "NXP", "Chips & Hardware", "workday", "nxp|wd3|careers"),
  c("motorolasolutions", "Motorola Solutions", "Chips & Hardware", "workday", "motorolasolutions|wd5|Careers"),

  // Banks & Finance
  c("jpmorgan", "JPMorgan Chase", "Banks & Finance", "oracle", "jpmc.fa.oraclecloud.com|CX_1001"),
  c("morganstanley", "Morgan Stanley", "Banks & Finance", "workday", "ms|wd5|External"),
  c("citi", "Citi", "Banks & Finance", "workday", "citi|wd5|2"),
  c("bofa", "Bank of America", "Banks & Finance", "workday", "ghr|wd1|Lateral-US"),
  c("wellsfargo", "Wells Fargo", "Banks & Finance", "workday", "wf|wd1|WellsFargoJobs"),
  c("barclays", "Barclays", "Banks & Finance", "workday", "barclays|wd3|External_Career_Site_Barclays"),
  c("deutschebank", "Deutsche Bank", "Banks & Finance", "workday", "db|wd3|DBWebsite"),
  c("blackrock", "BlackRock", "Banks & Finance", "workday", "blackrock|wd1|BlackRock_Professional"),
  c("statestreet", "State Street", "Banks & Finance", "workday", "statestreet|wd1|Global"),
  c("fidelity", "Fidelity", "Banks & Finance", "workday", "fmr|wd1|FidelityCareers"),
  c("capitalone", "Capital One", "Banks & Finance", "workday", "capitalone|wd12|Capital_One"),
  c("lseg", "LSEG", "Banks & Finance", "workday", "lseg|wd3|Careers"),
  c("goldmansachs", "Goldman Sachs", "Banks & Finance", "oracle", "hdpc.fa.us2.oraclecloud.com|LateralHiring"),
  c("amex", "American Express", "Banks & Finance", "oracle", "egug.fa.us2.oraclecloud.com|CX"),
  c("bny", "BNY", "Banks & Finance", "oracle", "eofe.fa.us2.oraclecloud.com|CX_1"),
  c("hsbc", "HSBC", "Banks & Finance", "eightfold-old", "portal.careers.hsbc.com|hsbc.com"),
  c("nomura", "Nomura", "Banks & Finance", "successfactors", "careers.nomura.com"),
  c("usbank", "U.S. Bank", "Banks & Finance", "phenom", "careers.usbank.com"),
  c("anz", "ANZ", "Banks & Finance", "successfactors", "careers.anz.com"),
  c("dtcc", "DTCC", "Banks & Finance", "oracle", "ebxr.fa.us2.oraclecloud.com|CX_1"),
  c("nasdaq", "Nasdaq", "Banks & Finance", "greenhouse", "nasdaq"),
  c("factset", "FactSet", "Banks & Finance", "workday", "factset|wd108|FactSetCareers"),
  c("swissre", "Swiss Re", "Banks & Finance", "successfactors", "careers.swissre.com"),
  c("chubb", "Chubb", "Banks & Finance", "oracle", "fa-ewgu-saasfaprod1.fa.ocs.oraclecloud.com|CX_1"),
  c("ion", "ION", "Banks & Finance", "lever", "ion"),
  c("experian", "Experian", "Banks & Finance", "smartrecruiters", "experian"),
  c("spglobal", "S&P Global", "Banks & Finance", "workday", "spgi|wd5|SPGI_Careers"),
  c("northerntrust", "Northern Trust", "Banks & Finance", "workday", "ntrs|wd1|northerntrust"),
  c("broadridge", "Broadridge", "Banks & Finance", "workday", "broadridge|wd5|Careers"),
  c("transunion", "TransUnion", "Banks & Finance", "workday", "transunion|wd5|TransUnion"),
  c("ssc", "SS&C Technologies", "Banks & Finance", "workday", "ssctech|wd1|SSCTechnologies"),
  c("lloyds", "Lloyds Technology Centre", "Banks & Finance", "workday", "lbg|wd3|Lloyds_Technology_Centre"),

  // Trading & Hedge Funds
  c("deshaw", "D. E. Shaw", "Trading & Hedge Funds", "deshaw"),
  c("towerresearch", "Tower Research Capital", "Trading & Hedge Funds", "greenhouse", "towerresearchcapital"),
  c("worldquant", "WorldQuant", "Trading & Hedge Funds", "greenhouse", "worldquant"),
  c("squarepoint", "Squarepoint Capital", "Trading & Hedge Funds", "greenhouse", "squarepointcapital"),
  c("graviton", "Graviton Research Capital", "Trading & Hedge Funds", "greenhouse", "gravitonresearchcapital"),
  c("imc", "IMC Trading", "Trading & Hedge Funds", "greenhouse", "imc"),
  c("jumptrading", "Jump Trading", "Trading & Hedge Funds", "greenhouse", "jumptrading"),
  c("qube", "Qube Research & Technologies", "Trading & Hedge Funds", "greenhouse", "quberesearchandtechnologies"),
  c("point72", "Point72", "Trading & Hedge Funds", "greenhouse", "point72"),
  c("aqr", "AQR", "Trading & Hedge Funds", "greenhouse", "aqr"),

  // Payments & Fintech
  c("visa", "Visa", "Payments & Fintech", "workday", "visa|wd5|Visa"),
  c("mastercard", "Mastercard", "Payments & Fintech", "workday", "mastercard|wd1|CorporateCareers"),
  c("paypal", "PayPal", "Payments & Fintech", "workday", "paypal|wd1|jobs"),
  c("stripe", "Stripe", "Payments & Fintech", "greenhouse", "stripe"),
  c("coinbase", "Coinbase", "Payments & Fintech", "greenhouse", "coinbase"),
  c("razorpay", "Razorpay", "Payments & Fintech", "greenhouse", "razorpaysoftwareprivatelimited"),
  c("paytm", "Paytm", "Payments & Fintech", "lever", "paytm"),
  c("zeta", "Zeta", "Payments & Fintech", "lever", "zeta"),
  c("cred", "CRED", "Payments & Fintech", "lever", "cred"),
  c("groww", "Groww", "Payments & Fintech", "greenhouse", "groww"),
  c("fampay", "FamPay", "Payments & Fintech", "lever", "fampay"),
  c("bureau", "Bureau", "Payments & Fintech", "ashby", "bureau"),
  c("fiserv", "Fiserv", "Payments & Fintech", "phenom", "careers.fiserv.com"),
  c("fis", "FIS", "Payments & Fintech", "phenom", "careers.fisglobal.com"),
  c("wise", "Wise", "Payments & Fintech", "smartrecruiters", "wise"),
  c("airwallex", "Airwallex", "Payments & Fintech", "ashby", "airwallex"),
  c("payoneer", "Payoneer", "Payments & Fintech", "greenhouse", "payoneer"),
  c("nium", "Nium", "Payments & Fintech", "lever", "nium"),
  c("tide", "Tide", "Payments & Fintech", "greenhouse", "tide"),

  // Indian product companies
  c("meesho", "Meesho", "Indian product companies", "lever", "meesho"),
  c("inmobi", "InMobi", "Indian product companies", "greenhouse", "inmobi"),
  c("hackerrank", "HackerRank", "Indian product companies", "greenhouse", "hackerrank"),
  c("hevodata", "Hevo Data", "Indian product companies", "lever", "hevodata"),
  c("mindtickle", "Mindtickle", "Indian product companies", "lever", "mindtickle"),
  c("sarvam", "Sarvam AI", "Indian product companies", "ashby", "sarvam"),
  c("plane", "Plane", "Indian product companies", "ashby", "plane"),
  c("sigmoid", "Sigmoid", "Indian product companies", "greenhouse", "sigmoid"),
  c("swiggy", "Swiggy", "Indian product companies", "smartrecruiters", "swiggy"),
  c("ixigo", "ixigo", "Indian product companies", "smartrecruiters", "ixigo"),
  c("tekion", "Tekion", "Indian product companies", "ashby", "tekion"),
  c("observeai", "Observe.AI", "Indian product companies", "greenhouse", "observeai"),
  c("lyzr", "Lyzr", "Indian product companies", "ashby", "lyzr"),
  c("smallest", "Smallest.ai", "Indian product companies", "ashby", "smallest"),
  c("ema", "Ema", "Indian product companies", "ashby", "ema"),

  // Travel, Retail & Media
  c("expedia", "Expedia", "Travel, Retail & Media", "workday", "expedia|wd108|search"),
  c("ebay", "eBay", "Travel, Retail & Media", "workday", "ebay|wd5|apply"),
  c("target", "Target", "Travel, Retail & Media", "workday", "target|wd5|targetcareers"),
  c("airbnb", "Airbnb", "Travel, Retail & Media", "greenhouse", "airbnb"),
  c("agoda", "Agoda", "Travel, Retail & Media", "greenhouse", "agoda"),
  c("sabre", "Sabre", "Travel, Retail & Media", "workday", "sabre|wd1|SabreJobs"),
  c("disney", "Disney", "Travel, Retail & Media", "workday", "disney|wd5|disneycareer"),
  c("warnerbros", "Warner Bros. Discovery", "Travel, Retail & Media", "workday", "warnerbros|wd5|global"),
  c("thomsonreuters", "Thomson Reuters", "Travel, Retail & Media", "workday", "thomsonreuters|wd5|External_Career_Site"),
  c("walmart", "Walmart", "Travel, Retail & Media", "workday", "walmart|wd504|WalmartExternal"),
  c("coupang", "Coupang", "Travel, Retail & Media", "greenhouse", "coupang"),
  c("grab", "Grab", "Travel, Retail & Media", "smartrecruiters", "grab"),
  c("roblox", "Roblox", "Travel, Retail & Media", "greenhouse", "roblox"),
  c("roku", "Roku", "Travel, Retail & Media", "greenhouse", "roku"),
  c("sixt", "SIXT", "Travel, Retail & Media", "smartrecruiters", "sixt"),
  c("comcast", "Comcast", "Travel, Retail & Media", "talentbrew", "jobs.comcast.com"),
  c("nielseniq", "NielsenIQ", "Travel, Retail & Media", "smartrecruiters", "nielseniq"),
  c("united", "United Airlines", "Travel, Retail & Media", "workday", "united|wd108|India_External"),
  c("marriott", "Marriott", "Travel, Retail & Media", "oracle", "ejwl.fa.us2.oraclecloud.com|MI_CS_1"),
  c("amadeus", "Amadeus", "Travel, Retail & Media", "workday", "amadeus|wd502|jobs"),

  // Consulting
  c("accenture", "Accenture", "Consulting", "workday", "accenture|wd103|AccentureCareers"),
  c("pwc", "PwC", "Consulting", "workday", "pwc|wd3|Global_Experienced_Careers"),
  c("gartner", "Gartner", "Consulting", "workday", "gartner|wd5|EXT"),
  c("ey", "EY", "Consulting", "successfactors", "careers.ey.com"),
  c("capgemini", "Capgemini", "Consulting", "successfactors", "careers.capgemini.com"),
  c("nttdata", "NTT DATA", "Consulting", "phenom", "careers.nttdata.com"),
  c("thoughtworks", "Thoughtworks", "Consulting", "ashby", "thoughtworks"),
  c("genpact", "Genpact", "Consulting", "workday", "genpact|wd108|External_Careers"),
  c("bcg", "BCG", "Consulting", "phenom", "careers.bcg.com"),
  c("marsh", "Marsh McLennan", "Consulting", "phenom", "careers.marsh.com"),
  c("concentrix", "Concentrix", "Consulting", "workday", "cnx|wd1|external_global"),

  // Industry & Healthcare
  c("philips", "Philips", "Industry & Healthcare", "workday", "philips|wd3|jobs-and-careers"),
  c("caterpillar", "Caterpillar", "Industry & Healthcare", "workday", "cat|wd5|CaterpillarCareers"),
  c("boeing", "Boeing", "Industry & Healthcare", "workday", "boeing|wd1|EXTERNAL_CAREERS"),
  c("shell", "Shell", "Industry & Healthcare", "workday", "shell|wd3|ShellCareers"),
  c("maersk", "Maersk", "Industry & Healthcare", "workday", "maersk|wd3|Maersk_Careers"),
  c("novartis", "Novartis", "Industry & Healthcare", "workday", "novartis|wd3|Novartis_Careers"),
  c("astrazeneca", "AstraZeneca", "Industry & Healthcare", "workday", "astrazeneca|wd3|Careers"),
  c("gsk", "GSK", "Industry & Healthcare", "workday", "gsk|wd5|GSKCareers"),
  c("pfizer", "Pfizer", "Industry & Healthcare", "workday", "pfizer|wd1|PfizerCareers"),
  c("honeywell", "Honeywell", "Industry & Healthcare", "oracle", "ibqbjb.fa.ocs.oraclecloud.com|CX_1"),
  c("gehealthcare", "GE HealthCare", "Industry & Healthcare", "phenom", "careers.gehealthcare.com"),
  c("siemenshealthineers", "Siemens Healthineers", "Industry & Healthcare", "phenom", "careers.siemens-healthineers.com"),
  c("geaerospace", "GE Aerospace", "Industry & Healthcare", "phenom", "careers.geaerospace.com"),
  c("unitedhealth", "UnitedHealth Group (Optum)", "Industry & Healthcare", "talentbrew", "careers.unitedhealthgroup.com"),
  c("cigna", "Cigna", "Industry & Healthcare", "phenom", "jobs.thecignagroup.com"),
  c("roche", "Roche", "Industry & Healthcare", "phenom", "careers.roche.com"),
  c("thermofisher", "Thermo Fisher Scientific", "Industry & Healthcare", "phenom", "jobs.thermofisher.com"),
  c("amgen", "Amgen", "Industry & Healthcare", "talentbrew", "careers.amgen.com"),
  c("sanofi", "Sanofi", "Industry & Healthcare", "talentbrew", "jobs.sanofi.com"),
  c("takeda", "Takeda", "Industry & Healthcare", "talentbrew", "jobs.takeda.com"),
  c("msd", "MSD (Merck)", "Industry & Healthcare", "phenom", "jobs.msd.com"),
  c("bd", "BD", "Industry & Healthcare", "talentbrew", "jobs.bd.com"),
  c("zocdoc", "Zocdoc", "Industry & Healthcare", "greenhouse", "zocdoc"),
  c("komodo", "Komodo Health", "Industry & Healthcare", "greenhouse", "komodohealth"),
  c("ford", "Ford", "Industry & Healthcare", "oracle", "efds.fa.em5.oraclecloud.com|CX_1"),
  c("volvo", "Volvo Group", "Industry & Healthcare", "successfactors", "jobs.volvogroup.com"),
  c("zf", "ZF", "Industry & Healthcare", "successfactors", "jobs.zf.com"),
  c("tatamotors", "Tata Motors", "Industry & Healthcare", "successfactors", "careers.tatamotors.com"),
  c("cummins", "Cummins", "Industry & Healthcare", "oracle", "fa-espx-saasfaprod1.fa.ocs.oraclecloud.com|CX_1"),
  c("eaton", "Eaton", "Industry & Healthcare", "eightfold", "eaton.eightfold.ai|eaton.com"),
  c("abb", "ABB", "Industry & Healthcare", "phenom", "careers.abb"),
  c("rtx", "RTX", "Industry & Healthcare", "phenom", "careers.rtx.com"),
  c("thales", "Thales", "Industry & Healthcare", "phenom", "careers.thalesgroup.com"),
  c("corning", "Corning", "Industry & Healthcare", "phenom", "careers.corning.com"),
  c("bakerhughes", "Baker Hughes", "Industry & Healthcare", "phenom", "careers.bakerhughes.com"),
  c("exxonmobil", "ExxonMobil", "Industry & Healthcare", "successfactors", "jobs.exxonmobil.com"),
  c("chevron", "Chevron", "Industry & Healthcare", "talentbrew", "careers.chevron.com"),
  c("cargill", "Cargill", "Industry & Healthcare", "talentbrew", "careers.cargill.com"),
  c("vodafone", "Vodafone (VOIS)", "Industry & Healthcare", "eightfold", "jobs.vodafone.com|vodafone.com"),
  c("medtronic", "Medtronic", "Industry & Healthcare", "workday", "medtronic|wd1|MedtronicCareers"),
  c("stryker", "Stryker", "Industry & Healthcare", "workday", "stryker|wd1|StrykerCareers"),
  c("bayer", "Bayer", "Industry & Healthcare", "workday", "bayer|wd103|Bayer_External_Career_Site"),
  c("aptiv", "Aptiv", "Industry & Healthcare", "workday", "aptiv|wd5|APTIV_CAREERS"),
  c("bp", "bp", "Industry & Healthcare", "workday", "bpinternational|wd3|bpCareers"),
  c("hitachi", "Hitachi", "Industry & Healthcare", "workday", "hitachi|wd1|hitachi"),
  c("athenahealth", "athenahealth", "Industry & Healthcare", "workday", "athenahealth|wd1|External"),
  c("lilly", "Eli Lilly", "Industry & Healthcare", "workday", "lilly|wd115|LLY"),
];

export const COMPANY_BY_ID = new Map(COMPANIES.map((co) => [co.id, co]));

/** "greenhouse:stripe"-style keys of boards the registry covers, so custom career-page lines don't fetch them twice. */
export const REGISTRY_BOARDS = new Set(
  COMPANIES.filter((co) => ["greenhouse", "lever", "ashby"].includes(co.platform)).map((co) => `${co.platform}:${co.key}`.toLowerCase()),
);
