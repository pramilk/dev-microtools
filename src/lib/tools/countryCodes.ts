/**
 * Names and ISO 3166-1 codes for the 177 countries in the Natural Earth 1:110m outline, keyed by
 * the outline's id (the ISO numeric code, or a slug for the three without one), plus the
 * aliases people actually type. `matchCountry` turns "USA", "United States", "us", "840" or
 * "Korea, Republic of" into the right outline. Pure data and lookup, no DOM.
 */

export interface CountryInfo {
  /** The outline id in worldCountries110m (ISO 3166-1 numeric, zero-padded, or a slug). */
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2, or '' where there is none. */
  iso2: string;
  /** ISO 3166-1 alpha-3, or '' where there is none. */
  iso3: string;
  aliases: readonly string[];
}

const c = (id: string, iso2: string, iso3: string, name: string, ...aliases: string[]): CountryInfo => ({ id, iso2, iso3, name, aliases });

export const COUNTRIES: readonly CountryInfo[] = [
  c('004', 'AF', 'AFG', 'Afghanistan'),
  c('008', 'AL', 'ALB', 'Albania'),
  c('010', 'AQ', 'ATA', 'Antarctica'),
  c('012', 'DZ', 'DZA', 'Algeria'),
  c('024', 'AO', 'AGO', 'Angola'),
  c('031', 'AZ', 'AZE', 'Azerbaijan'),
  c('032', 'AR', 'ARG', 'Argentina'),
  c('036', 'AU', 'AUS', 'Australia'),
  c('040', 'AT', 'AUT', 'Austria'),
  c('044', 'BS', 'BHS', 'Bahamas', 'The Bahamas', 'Bahamas, The'),
  c('050', 'BD', 'BGD', 'Bangladesh'),
  c('051', 'AM', 'ARM', 'Armenia'),
  c('056', 'BE', 'BEL', 'Belgium'),
  c('064', 'BT', 'BTN', 'Bhutan'),
  c('068', 'BO', 'BOL', 'Bolivia', 'Bolivia, Plurinational State of', 'Plurinational State of Bolivia'),
  c('070', 'BA', 'BIH', 'Bosnia and Herzegovina', 'Bosnia and Herz.', 'Bosnia', 'Bosnia-Herzegovina'),
  c('072', 'BW', 'BWA', 'Botswana'),
  c('076', 'BR', 'BRA', 'Brazil', 'Brasil'),
  c('084', 'BZ', 'BLZ', 'Belize'),
  c('090', 'SB', 'SLB', 'Solomon Islands', 'Solomon Is.'),
  c('096', 'BN', 'BRN', 'Brunei', 'Brunei Darussalam'),
  c('100', 'BG', 'BGR', 'Bulgaria'),
  c('104', 'MM', 'MMR', 'Myanmar', 'Burma', 'Myanmar (Burma)'),
  c('108', 'BI', 'BDI', 'Burundi'),
  c('112', 'BY', 'BLR', 'Belarus'),
  c('116', 'KH', 'KHM', 'Cambodia'),
  c('120', 'CM', 'CMR', 'Cameroon'),
  c('124', 'CA', 'CAN', 'Canada'),
  c('140', 'CF', 'CAF', 'Central African Republic', 'Central African Rep.', 'CAR'),
  c('144', 'LK', 'LKA', 'Sri Lanka'),
  c('148', 'TD', 'TCD', 'Chad'),
  c('152', 'CL', 'CHL', 'Chile'),
  c('156', 'CN', 'CHN', 'China', "People's Republic of China", 'PRC', 'Mainland China'),
  c('158', 'TW', 'TWN', 'Taiwan', 'Taiwan, Province of China', 'Republic of China', 'Chinese Taipei'),
  c('170', 'CO', 'COL', 'Colombia'),
  c('178', 'CG', 'COG', 'Republic of the Congo', 'Congo', 'Congo-Brazzaville', 'Congo (Brazzaville)', 'Congo, Rep.', 'Congo Republic'),
  c('180', 'CD', 'COD', 'Democratic Republic of the Congo', 'Dem. Rep. Congo', 'DR Congo', 'DRC', 'Congo-Kinshasa', 'Congo (Kinshasa)', 'Congo, Dem. Rep.', 'Congo, Democratic Republic of the', 'Zaire'),
  c('188', 'CR', 'CRI', 'Costa Rica'),
  c('191', 'HR', 'HRV', 'Croatia'),
  c('192', 'CU', 'CUB', 'Cuba'),
  c('196', 'CY', 'CYP', 'Cyprus'),
  c('203', 'CZ', 'CZE', 'Czechia', 'Czech Republic'),
  c('204', 'BJ', 'BEN', 'Benin'),
  c('208', 'DK', 'DNK', 'Denmark'),
  c('214', 'DO', 'DOM', 'Dominican Republic', 'Dominican Rep.'),
  c('218', 'EC', 'ECU', 'Ecuador'),
  c('222', 'SV', 'SLV', 'El Salvador'),
  c('226', 'GQ', 'GNQ', 'Equatorial Guinea', 'Eq. Guinea'),
  c('231', 'ET', 'ETH', 'Ethiopia'),
  c('232', 'ER', 'ERI', 'Eritrea'),
  c('233', 'EE', 'EST', 'Estonia'),
  c('238', 'FK', 'FLK', 'Falkland Islands', 'Falkland Is.', 'Falkland Islands (Malvinas)', 'Malvinas'),
  c('242', 'FJ', 'FJI', 'Fiji'),
  c('246', 'FI', 'FIN', 'Finland'),
  c('250', 'FR', 'FRA', 'France'),
  c('260', 'TF', 'ATF', 'French Southern and Antarctic Lands', 'Fr. S. Antarctic Lands', 'French Southern Territories'),
  c('262', 'DJ', 'DJI', 'Djibouti'),
  c('266', 'GA', 'GAB', 'Gabon'),
  c('268', 'GE', 'GEO', 'Georgia'),
  c('270', 'GM', 'GMB', 'Gambia', 'The Gambia', 'Gambia, The'),
  c('275', 'PS', 'PSE', 'Palestine', 'State of Palestine', 'Palestinian Territories', 'West Bank and Gaza'),
  c('276', 'DE', 'DEU', 'Germany', 'Deutschland'),
  c('288', 'GH', 'GHA', 'Ghana'),
  c('300', 'GR', 'GRC', 'Greece'),
  c('304', 'GL', 'GRL', 'Greenland'),
  c('320', 'GT', 'GTM', 'Guatemala'),
  c('324', 'GN', 'GIN', 'Guinea'),
  c('328', 'GY', 'GUY', 'Guyana'),
  c('332', 'HT', 'HTI', 'Haiti'),
  c('340', 'HN', 'HND', 'Honduras'),
  c('348', 'HU', 'HUN', 'Hungary'),
  c('352', 'IS', 'ISL', 'Iceland'),
  c('356', 'IN', 'IND', 'India'),
  c('360', 'ID', 'IDN', 'Indonesia'),
  c('364', 'IR', 'IRN', 'Iran', 'Iran, Islamic Republic of', 'Islamic Republic of Iran', 'Iran, Islamic Rep.'),
  c('368', 'IQ', 'IRQ', 'Iraq'),
  c('372', 'IE', 'IRL', 'Ireland', 'Republic of Ireland', 'Éire'),
  c('376', 'IL', 'ISR', 'Israel'),
  c('380', 'IT', 'ITA', 'Italy', 'Italia'),
  c('384', 'CI', 'CIV', "Côte d'Ivoire", 'Ivory Coast', "Cote d'Ivoire"),
  c('388', 'JM', 'JAM', 'Jamaica'),
  c('392', 'JP', 'JPN', 'Japan'),
  c('398', 'KZ', 'KAZ', 'Kazakhstan'),
  c('400', 'JO', 'JOR', 'Jordan'),
  c('404', 'KE', 'KEN', 'Kenya'),
  c('408', 'KP', 'PRK', 'North Korea', "Korea, Democratic People's Republic of", "Democratic People's Republic of Korea", 'DPRK', 'Korea, Dem. Rep.', "Korea, Dem. People's Rep."),
  c('410', 'KR', 'KOR', 'South Korea', 'Korea, Republic of', 'Republic of Korea', 'Korea, Rep.', 'Korea'),
  c('414', 'KW', 'KWT', 'Kuwait'),
  c('417', 'KG', 'KGZ', 'Kyrgyzstan', 'Kyrgyz Republic'),
  c('418', 'LA', 'LAO', 'Laos', 'Lao PDR', "Lao People's Democratic Republic"),
  c('422', 'LB', 'LBN', 'Lebanon'),
  c('426', 'LS', 'LSO', 'Lesotho'),
  c('428', 'LV', 'LVA', 'Latvia'),
  c('430', 'LR', 'LBR', 'Liberia'),
  c('434', 'LY', 'LBY', 'Libya'),
  c('440', 'LT', 'LTU', 'Lithuania'),
  c('442', 'LU', 'LUX', 'Luxembourg'),
  c('450', 'MG', 'MDG', 'Madagascar'),
  c('454', 'MW', 'MWI', 'Malawi'),
  c('458', 'MY', 'MYS', 'Malaysia'),
  c('466', 'ML', 'MLI', 'Mali'),
  c('478', 'MR', 'MRT', 'Mauritania'),
  c('484', 'MX', 'MEX', 'Mexico', 'México'),
  c('496', 'MN', 'MNG', 'Mongolia'),
  c('498', 'MD', 'MDA', 'Moldova', 'Republic of Moldova', 'Moldova, Republic of'),
  c('499', 'ME', 'MNE', 'Montenegro'),
  c('504', 'MA', 'MAR', 'Morocco'),
  c('508', 'MZ', 'MOZ', 'Mozambique'),
  c('512', 'OM', 'OMN', 'Oman'),
  c('516', 'NA', 'NAM', 'Namibia'),
  c('524', 'NP', 'NPL', 'Nepal'),
  c('528', 'NL', 'NLD', 'Netherlands', 'The Netherlands', 'Holland', 'Nederland'),
  c('540', 'NC', 'NCL', 'New Caledonia'),
  c('548', 'VU', 'VUT', 'Vanuatu'),
  c('554', 'NZ', 'NZL', 'New Zealand', 'Aotearoa'),
  c('558', 'NI', 'NIC', 'Nicaragua'),
  c('562', 'NE', 'NER', 'Niger'),
  c('566', 'NG', 'NGA', 'Nigeria'),
  c('578', 'NO', 'NOR', 'Norway'),
  c('586', 'PK', 'PAK', 'Pakistan'),
  c('591', 'PA', 'PAN', 'Panama'),
  c('598', 'PG', 'PNG', 'Papua New Guinea'),
  c('600', 'PY', 'PRY', 'Paraguay'),
  c('604', 'PE', 'PER', 'Peru'),
  c('608', 'PH', 'PHL', 'Philippines'),
  c('616', 'PL', 'POL', 'Poland'),
  c('620', 'PT', 'PRT', 'Portugal'),
  c('624', 'GW', 'GNB', 'Guinea-Bissau', 'Guinea Bissau'),
  c('626', 'TL', 'TLS', 'Timor-Leste', 'East Timor', 'Timor Leste'),
  c('630', 'PR', 'PRI', 'Puerto Rico'),
  c('634', 'QA', 'QAT', 'Qatar'),
  c('642', 'RO', 'ROU', 'Romania'),
  c('643', 'RU', 'RUS', 'Russia', 'Russian Federation'),
  c('646', 'RW', 'RWA', 'Rwanda'),
  c('682', 'SA', 'SAU', 'Saudi Arabia'),
  c('686', 'SN', 'SEN', 'Senegal'),
  c('688', 'RS', 'SRB', 'Serbia'),
  c('694', 'SL', 'SLE', 'Sierra Leone'),
  c('703', 'SK', 'SVK', 'Slovakia', 'Slovak Republic'),
  c('704', 'VN', 'VNM', 'Vietnam', 'Viet Nam'),
  c('705', 'SI', 'SVN', 'Slovenia'),
  c('706', 'SO', 'SOM', 'Somalia'),
  c('710', 'ZA', 'ZAF', 'South Africa'),
  c('716', 'ZW', 'ZWE', 'Zimbabwe'),
  c('724', 'ES', 'ESP', 'Spain', 'España'),
  c('728', 'SS', 'SSD', 'South Sudan', 'S. Sudan'),
  c('729', 'SD', 'SDN', 'Sudan'),
  c('732', 'EH', 'ESH', 'Western Sahara', 'W. Sahara'),
  c('740', 'SR', 'SUR', 'Suriname', 'Surinam'),
  c('748', 'SZ', 'SWZ', 'Eswatini', 'eSwatini', 'Swaziland'),
  c('752', 'SE', 'SWE', 'Sweden'),
  c('756', 'CH', 'CHE', 'Switzerland'),
  c('760', 'SY', 'SYR', 'Syria', 'Syrian Arab Republic'),
  c('762', 'TJ', 'TJK', 'Tajikistan'),
  c('764', 'TH', 'THA', 'Thailand'),
  c('768', 'TG', 'TGO', 'Togo'),
  c('780', 'TT', 'TTO', 'Trinidad and Tobago', 'Trinidad & Tobago'),
  c('784', 'AE', 'ARE', 'United Arab Emirates', 'UAE'),
  c('788', 'TN', 'TUN', 'Tunisia'),
  c('792', 'TR', 'TUR', 'Turkey', 'Türkiye', 'Turkiye'),
  c('795', 'TM', 'TKM', 'Turkmenistan'),
  c('800', 'UG', 'UGA', 'Uganda'),
  c('804', 'UA', 'UKR', 'Ukraine'),
  c('807', 'MK', 'MKD', 'North Macedonia', 'Macedonia', 'Republic of North Macedonia'),
  c('818', 'EG', 'EGY', 'Egypt', 'Egypt, Arab Rep.'),
  c('826', 'GB', 'GBR', 'United Kingdom', 'UK', 'U.K.', 'Great Britain', 'Britain', 'United Kingdom of Great Britain and Northern Ireland'),
  c('834', 'TZ', 'TZA', 'Tanzania', 'United Republic of Tanzania', 'Tanzania, United Republic of'),
  c('840', 'US', 'USA', 'United States', 'United States of America', 'U.S.', 'U.S.A.', 'America'),
  c('854', 'BF', 'BFA', 'Burkina Faso'),
  c('858', 'UY', 'URY', 'Uruguay'),
  c('860', 'UZ', 'UZB', 'Uzbekistan'),
  c('862', 'VE', 'VEN', 'Venezuela', 'Venezuela, Bolivarian Republic of', 'Venezuela, RB'),
  c('887', 'YE', 'YEM', 'Yemen', 'Yemen, Rep.'),
  c('894', 'ZM', 'ZMB', 'Zambia'),
  c('kosovo', 'XK', 'XKX', 'Kosovo'),
  c('n-cyprus', '', '', 'Northern Cyprus', 'N. Cyprus', 'Turkish Republic of Northern Cyprus'),
  c('somaliland', '', '', 'Somaliland'),
];

const BY_ID = new Map(COUNTRIES.map((info) => [info.id, info]));

export const countryInfo = (id: string): CountryInfo | undefined => BY_ID.get(id);

/** Lower case, accents and punctuation removed, "&" read as "and", a leading "the" dropped. */
export function normaliseCountryName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.'’,()]/g, ' ')
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

const INDEX: Map<string, string> = (() => {
  const index = new Map<string, string>();
  const add = (key: string, id: string) => {
    if (key !== '' && !index.has(key)) index.set(key, id);
  };
  for (const info of COUNTRIES) {
    add(normaliseCountryName(info.name), info.id);
    for (const alias of info.aliases) add(normaliseCountryName(alias), info.id);
  }
  // Codes after names, so a name always wins over a code that happens to spell it.
  for (const info of COUNTRIES) {
    if (info.iso2) add(info.iso2.toLowerCase(), info.id);
    if (info.iso3) add(info.iso3.toLowerCase(), info.id);
    if (/^\d+$/.test(info.id)) {
      add(info.id, info.id);
      add(String(Number(info.id)), info.id);
    }
  }
  return index;
})();

/**
 * The outline id for a country written as a name, alias, ISO alpha-2 / alpha-3 code or ISO
 * numeric code; undefined when it is not one of the 177 drawn countries.
 */
export function matchCountry(text: string): string | undefined {
  const key = normaliseCountryName(text);
  return key === '' ? undefined : INDEX.get(key);
}
