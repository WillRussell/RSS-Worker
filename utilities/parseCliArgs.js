const { parseArgs } = require('util');

const PODCASTIFY_USAGE = 'Usage: node podcastify [--full] <video-url>';

// Returns { url, full }. --full keeps the whole video by skipping SponsorBlock
// removal for this run. Unknown flags throw, so a typo such as --ful fails
// before anything is downloaded.
module.exports.parsePodcastifyArgs = (argv) => {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { full: { type: 'boolean' } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    if (!String(error.code).startsWith('ERR_PARSE_ARGS')) throw error;
    // Keep Node's first sentence ("Unknown option '--ful'.") and drop its
    // advice about '--', which does not apply here.
    const reason = error.message.split(/\.\s/)[0].replace(/\.?$/, '.');
    throw new Error(`${reason}\n${PODCASTIFY_USAGE}`);
  }

  const { positionals, values } = parsed;
  if (positionals.length !== 1) throw new Error(PODCASTIFY_USAGE);

  return { url: positionals[0], full: Boolean(values.full) };
};
