import {
  getFeaturedPinnedItems,
  getNewsItems,
  getProjects,
  getPublications,
} from '../content/api';
import getArxivFeed from '../content/arxivFeed';
import getJobsFeed from '../content/jobsFeed';
import getInterfolioJobsFeed from '../content/interfolioJobsFeed';
import getChronicleJobsFeed from '../content/chronicleJobsFeed';
import getInsideHigherEdJobsFeed from '../content/insideHigherEdJobsFeed';
import getFacultyJobsFeed from '../content/facultyJobsFeed';
import buildSourceJobsFeed from '../content/sourceJobsFeed';
import jobsDailyData from '../data/jobsDaily.json';

// The feed JSON files are replaced daily by an external workflow. These tests
// check the feed-building logic against fixed fixtures so a data push cannot
// break CI. The shape of the real files is checked by scripts/validate-content.js.
jest.mock('../data/jobsDaily.json', () => ({
  header: { model: 'fixture-model', generatedAt: '2026-09-12T08:00:00-04:00', source: 'TTAP Daily Feed' },
  items: [
    {
      id: 'ttap-1', title: 'TTAP role', url: 'https://example.com/ttap/1', date: '2026-09-12', fitScore: 2, isNew: true,
    },
    {
      id: 'ttap-2', title: 'Older TTAP role', url: 'https://example.com/ttap/2', date: '2026-09-01', fitScore: 0, isNew: false,
    },
    // Same URL as an Interfolio item, to exercise de-duplication.
    {
      id: 'ttap-3', title: 'Shared role', url: 'https://apply.interfolio.com/1', date: '2026-09-10', fitScore: 1, isNew: false,
    },
  ],
}));
jest.mock('../data/interfolioJobsSummary.json', () => ({
  // Producer metadata is shorter than the route label on purpose.
  header: { model: 'fixture-model', generatedAt: '2026-09-12T08:00:00-04:00', source: 'Interfolio' },
  items: [
    {
      id: 'apply-1', title: 'Shared role', url: 'https://apply.interfolio.com/1', date: '2026-09-10', fitScore: 1, isNew: false,
    },
    {
      id: 'apply-2', title: 'Interfolio role', url: 'https://apply.interfolio.com/2', date: '2026-09-11', fitScore: 3, isNew: true,
    },
  ],
}));
jest.mock('../data/chronicleJobsSummary.json', () => ({
  header: { model: 'fixture-model', generatedAt: '2026-09-12T08:00:00-04:00', source: 'Chronicle Faculty Jobs' },
  items: [
    {
      id: 'jobs-1', title: 'Chronicle role', url: 'https://jobs.chronicle.com/job/1', date: '2026-09-09', fitScore: 1, isNew: false,
    },
  ],
}));
jest.mock('../data/insideHigherEdJobsSummary.json', () => ({
  header: { model: 'fixture-model', generatedAt: '2026-09-12T08:00:00-04:00', source: 'Inside Higher Ed Faculty Jobs' },
  items: [
    {
      id: 'careers-1', title: 'Inside Higher Ed role', url: 'https://careers.insidehighered.com/job/1', date: '2026-09-08', fitScore: 0, isNew: true,
    },
  ],
}));
jest.mock('../data/arXivDaily.json', () => ({
  header: { model: 'fixture-model', generatedAt: '2026-09-12T08:00:00-04:00', source: 'arXiv Daily Feed' },
  items: [
    {
      id: 'arxiv-1', title: 'New paper', url: 'https://arxiv.org/abs/2609.00001v1', date: '2026-09-12', summary: 'New.',
    },
    {
      id: 'arxiv-2', title: 'Old paper', url: 'https://arxiv.org/abs/2609.00002v1', date: '2026-09-11', summary: 'Old.',
    },
  ],
}));

describe('content API', () => {
  it('returns projects sorted by descending date', () => {
    const projects = getProjects();
    expect(projects.length).toBeGreaterThan(0);

    const firstUnpinnedIndex = projects.findIndex((item) => !item.pinned);
    if (firstUnpinnedIndex !== -1) {
      expect(projects.slice(0, firstUnpinnedIndex).every((item) => item.pinned)).toBe(true);
      expect(projects.slice(firstUnpinnedIndex).every((item) => !item.pinned)).toBe(true);
    }
  });

  it('returns validated news and publication collections', () => {
    const news = getNewsItems();
    const publications = getPublications();

    expect(news.every((item) => /^https?:\/\//.test(item.link))).toBe(true);
    expect(publications.every((item) => Number.isInteger(item.year))).toBe(true);
    expect(publications.every((item) => item.authors.length > 0)).toBe(true);
  });

  it('merges TTAP and faculty feeds by URL in descending date order', () => {
    const jobs = getJobsFeed();
    const ttap = buildSourceJobsFeed(jobsDailyData, 'TTAP Daily Feed');
    const faculty = getFacultyJobsFeed();
    const expectedUrls = new Set([...ttap.items, ...faculty.items].map((item) => item.url));
    expect(jobs.items.length).toBeGreaterThan(0);
    expect(jobs.items.every((item) => /^https?:\/\//.test(item.url))).toBe(true);
    expect(jobs.items.every((item) => Number.isInteger(item.metadata.stars))).toBe(true);
    expect(new Set(jobs.items.map((item) => item.url)).size).toBe(jobs.items.length);
    expect(new Set(jobs.items.map((item) => item.url))).toEqual(expectedUrls);
    expect(new Set(jobs.items.map((item) => item.source))).toEqual(new Set([
      'TTAP Daily Feed', ...faculty.sources,
    ]));
    const dates = jobs.items.map((item) => new Date(item.date).getTime());
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(jobs.header.notes.join(' ')).not.toMatch(/source filter/i);
  });

  it('returns arxiv feed from JSON records', () => {
    const arxiv = getArxivFeed();
    expect(arxiv.items.length).toBeGreaterThan(0);
    expect(arxiv.items.every((item) => /^https?:\/\//.test(item.url))).toBe(true);
    expect(arxiv.items.map((item) => item.metadata.isNew)).toEqual([true, false]);
  });

  it('returns the independent Interfolio feed', () => {
    const interfolio = getInterfolioJobsFeed();
    expect(interfolio.header.model).toEqual(expect.any(String));
    expect(interfolio.source).toBe('Interfolio Faculty Jobs');
    expect(Array.isArray(interfolio.items)).toBe(true);
  });

  it('uses the route source label when producer metadata is shorter', () => {
    const feed = buildSourceJobsFeed(
      {
        header: { source: 'Interfolio' },
        items: [{
          title: 'Example role',
          date: '2026-08-15',
          url: 'https://apply.interfolio.com/1',
        }],
      },
      'Interfolio Faculty Jobs',
    );

    expect(feed.source).toBe('Interfolio Faculty Jobs');
    expect(feed.items[0].source).toBe('Interfolio Faculty Jobs');
  });

  it('returns the independent Chronicle feed', () => {
    const chronicle = getChronicleJobsFeed();
    expect(chronicle.header.model).toEqual(expect.any(String));
    expect(chronicle.source).toBe('Chronicle Faculty Jobs');
    expect(Array.isArray(chronicle.items)).toBe(true);
  });

  it('returns the independent Inside Higher Ed feed', () => {
    const insideHigherEd = getInsideHigherEdJobsFeed();
    expect(insideHigherEd.header.model).toEqual(expect.any(String));
    expect(insideHigherEd.source).toBe('Inside Higher Ed Faculty Jobs');
    expect(Array.isArray(insideHigherEd.items)).toBe(true);
  });

  it('combines all three faculty job feeds with source choices', () => {
    const facultyJobs = getFacultyJobsFeed();
    expect(facultyJobs.source).toBe('Faculty Jobs');
    expect(facultyJobs.sources).toEqual([
      'Interfolio Faculty Jobs',
      'Chronicle Faculty Jobs',
      'Inside Higher Ed Faculty Jobs',
    ]);
    expect(facultyJobs.items.every((item) => facultyJobs.sources.includes(item.source))).toBe(true);
  });

  it('returns featured feed from pinned project and news items', () => {
    const featured = getFeaturedPinnedItems();
    expect(featured.length).toBeGreaterThan(0);
    expect(featured.every((item) => /^https?:\/\//.test(item.url))).toBe(true);

    const timestamps = featured.map((item) => new Date(item.date).getTime());
    const sorted = [...timestamps].sort((a, b) => b - a);
    expect(timestamps).toEqual(sorted);
  });
});
