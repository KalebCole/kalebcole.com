import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReadmeProjects } from '../src/lib/github-profile.mjs';

export async function compareCaptions(projects, fetchDescription) {
  const mismatches = [];
  for (const { name, readme } of projects) {
    const caption = readme.description.trim();
    let description;
    try {
      description = (await fetchDescription(readme.repo))?.trim() ?? '';
    } catch {
      continue;
    }
    if (caption !== description) mismatches.push({ name, caption, description });
  }
  return mismatches;
}

function annotation(message) {
  return message.replaceAll('\u2014', '-').replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

async function checkProfileCaptions() {
  const token = process.env.GH_TOKEN;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const mismatches = await compareCaptions(loadReadmeProjects(), async (repo) => {
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { description } = await response.json();
      if (description !== null && typeof description !== 'string') {
        throw new Error('Invalid description in GitHub response');
      }
      return description;
    } catch (error) {
      console.log(`::notice::Could not check README caption for ${repo}: ${annotation(error.message)}`);
      throw error;
    }
  });
  for (const { name, caption, description } of mismatches) {
    console.log(`::warning::README caption for ${name} differs from the repo description: ${annotation(`README has ${JSON.stringify(caption)}; GitHub has ${JSON.stringify(description)}.`)}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await checkProfileCaptions();
  } catch (error) {
    console.log(`::notice::Could not check README captions: ${annotation(error.message)}`);
  }
}
