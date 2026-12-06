import { getPinnedRepos } from './github.mjs';

// The series has its own row with a website link.
export const featuredRepoUrls = new Set(['https://github.com/microsoft/student-learning-series']);

export const repoOverrides = {
  'KalebCole/partiful-cli': {
    name: 'partiful-cli',
    description: 'Reverse-engineered Partiful’s API into an agentic CLI for managing events. My favorite workflows match invitations against my calendar and help me find events around Seattle.',
    url: 'https://kalebcole.github.io/partiful-cli/',
    image: '/projects/partiful-cli-website.webp',
    imageWidth: 1200,
    imageHeight: 630,
    imageAlt: 'Partiful CLI homepage with the headline Your agent has the party covered',
    readme: {
      repo: 'KalebCole/partiful-cli',
      description: 'Agentic CLI for creating Partiful events and checking RSVPs',
      imageAlt: 'The partiful-cli website.',
      asset: 'proj-partiful',
      crop: { height: 576 },
    },
  },
  'KalebCole/uprint-cli': {
    name: 'uprint-cli',
    description: 'Agentic CLI for Microsoft Employees to print hassle-free at the Redmond campus',
    url: 'https://kalebcole.github.io/uprint-cli/',
    image: '/projects/uprint-website.webp',
    imageWidth: 1200,
    imageHeight: 630,
    imageAlt: 'uprint website homepage with its terminal printing workflow',
    readme: {
      repo: 'KalebCole/uprint-cli',
      description: 'Agentic CLI for Microsoft employees to print hassle-free at the Redmond campus',
      imageAlt: 'The uprint-cli website.',
      asset: 'proj-uprint',
    },
  },
};

export const readmeSeriesProject = {
  name: 'student-learning-series',
  url: 'https://aka.ms/student-learning-series-website',
  readme: {
    repo: 'microsoft/student-learning-series',
    description: 'The set of artifacts used for the Microsoft Student Demo series.',
    imageAlt: 'The student-learning-series website.',
    asset: 'proj-series',
    source: 'github-profile/sources/student-learning-series-share.jpg',
  },
};

export function getDisplayedProjects({ limit, snapshot = getPinnedRepos() } = {}) {
  const { repos, status, verifiedAt } = snapshot;
  const unfeaturedRepos = repos.filter((repo) => !featuredRepoUrls.has(repo.url.replace(/\/$/, '')));
  // The site's limit includes the separately rendered series row.
  const displayedRepos = typeof limit === 'number' ? unfeaturedRepos.slice(0, Math.max(0, limit - 1)) : unfeaturedRepos;
  const projects = displayedRepos.map((repo) => {
    const identity = new URL(repo.url).pathname.replace(/\/$/, '').slice(1);
    const override = repoOverrides[identity];
    return {
      ...repo,
      ...override,
      image: override?.image ?? `https://opengraph.githubassets.com/1/${identity}`,
      imageWidth: override?.imageWidth ?? 1200,
      imageHeight: override?.imageHeight ?? 600,
      imageAlt: override?.imageAlt ?? `GitHub preview for ${identity}`,
    };
  });
  return { projects, status, verifiedAt };
}
