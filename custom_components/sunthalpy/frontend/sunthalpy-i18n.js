// Texts of the dashboard and its graphs, in the language of the user.

const TEXTS_URL = "/sunthalpy_i18n";
// One file for each of these in the i18n folder.
const LANGUAGES = ["ar", "ca", "de", "en", "es", "fr", "hi", "ja", "ru", "zh-Hans"];

const resolve = (language) =>
  LANGUAGES.find((code) => code === language) ||
  LANGUAGES.find((code) => code === language.split("-")[0]) ||
  "en";

const files = new Map();

const read = (code) => {
  if (!files.has(code)) {
    const request = fetch(`${TEXTS_URL}/${code}.json`, { cache: "no-cache" }).then((response) => {
      if (!response.ok) throw new Error(`No texts for ${code}`);
      return response.json();
    });
    request.catch(() => files.delete(code));
    files.set(code, request);
  }
  return files.get(code);
};

// English fills in whatever a language lacks.
export async function loadTexts(language = "en") {
  const code = resolve(language);
  const [english, own] = await Promise.all([read("en"), code === "en" ? {} : read(code).catch(() => ({}))]);
  return { ...english, ...own };
}

// "{name}" in a text is replaced with values.name.
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
