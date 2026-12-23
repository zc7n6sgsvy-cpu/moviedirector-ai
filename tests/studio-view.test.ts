import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import StudioViewSwitcher from '../components/StudioViewSwitcher';
import WatchVideosDrawer from '../components/WatchVideosDrawer';
import {
  applyStudioTabNavigation,
  buildProjectVideoLibrary,
  closeWatchVideos,
  DEFAULT_STUDIO_VIEW_STATE,
  firstShotReadyToAnimate,
  fullProjectViewLabel,
  jumpToStudioScene,
  listProjectScenes,
  openWatchVideos,
  projectVideoCount,
  selectStudioScope,
  watchClipNow,
  watchVideosButtonLabel,
} from '../lib/studio-view';
import type { Project } from '../lib/types';

const movie: Project = {
  id: 'movie-1',
  title: 'Harbor Lights',
  type: 'film',
  format: 'movie',
  logline: 'A night crew keeps a failing pier open.',
  berserker: false,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
  scenes: [
    { id: 'sc2', number: 2, title: 'Lamp Room', shotIds: ['s3'] },
    { id: 'sc1', number: 1, title: 'Pier', shotIds: ['s1', 's2'] },
  ],
  shots: [
    {
      id: 's1',
      number: 1,
      description: 'Wide pier',
      camera: 'wide',
      duration: 5,
      sceneId: 'sc1',
      imageUrl: 'https://cdn.example/1.jpg',
      videoUrl: 'https://cdn.example/1.mp4',
      lastVideoQuality: 'draft',
    },
    {
      id: 's2',
      number: 2,
      description: 'Close lamp',
      camera: 'close',
      duration: 4,
      sceneId: 'sc1',
      imageUrl: 'https://cdn.example/2.jpg',
    },
    {
      id: 's3',
      number: 3,
      description: 'Door light',
      camera: 'insert',
      duration: 3,
      sceneId: 'sc2',
      imageUrl: 'https://cdn.example/3.jpg',
      videoUrl: 'https://cdn.example/3.mp4',
      lastVideoQuality: 'final',
    },
  ],
  masterRenders: [
    {
      url: 'https://cdn.example/master.mp4',
      renderedAt: '2026-12-23T01:00:00.000Z',
      aspectRatio: '16:9',
    },
  ],
};

const series: Project = {
  ...movie,
  id: 'show-1',
  type: 'sitcom',
  format: 'show',
  masterRenders: [],
};

describe('studio view switcher labels, video library, and state', () => {
  it('labels Full Movie vs Full Episode from format, with a crisp fallback', () => {
    assert.equal(fullProjectViewLabel({ format: 'movie', type: 'film' }), 'Full Movie');
    assert.equal(fullProjectViewLabel({ format: 'show', type: 'sitcom' }), 'Full Episode');
    assert.equal(fullProjectViewLabel({ type: 'sitcom' }), 'Full Episode');
    assert.equal(fullProjectViewLabel({ type: 'film' }), 'Full Movie');
    assert.equal(fullProjectViewLabel({}), 'Full Episode');
    assert.equal(fullProjectViewLabel(null), 'Full Episode');
  });

  it('counts, groups, and orders clips plus full renders, including the empty state', () => {
    const library = buildProjectVideoLibrary(movie);
    assert.equal(projectVideoCount(movie), 3);
    assert.equal(watchVideosButtonLabel(library.totalCount), 'Watch Videos (3)');
    assert.equal(library.masters.length, 1);
    assert.equal(library.masters[0].url, 'https://cdn.example/master.mp4');
    assert.deepEqual(
      library.groups.map((group) => group.id),
      ['sc1', 'sc2']
    );
    assert.equal(library.groups[0].clips[0].shotId, 's1');
    assert.equal(library.groups[1].clips[0].shotNumber, 3);
    assert.equal(library.groups[0].clips[0].quality, 'draft');
    assert.equal(library.groups[1].clips[0].quality, 'final');
    assert.equal(library.empty, false);

    const empty = buildProjectVideoLibrary({ shots: [], format: 'movie', type: 'film' });
    assert.equal(empty.empty, true);
    assert.equal(empty.totalCount, 0);
    assert.equal(watchVideosButtonLabel(0), 'Watch Videos (0)');
    assert.equal(firstShotReadyToAnimate(movie)?.id, 's2');
  });

  it('lists scenes in stored order and transitions Scenes / Full / Watch Videos state', () => {
    const scenes = listProjectScenes(series);
    assert.deepEqual(
      scenes.map((scene) => scene.number),
      [1, 2]
    );

    const opened = selectStudioScope(DEFAULT_STUDIO_VIEW_STATE, 'full');
    assert.equal(opened.scope, 'full');
    const jumped = jumpToStudioScene(opened, 'sc1');
    assert.equal(jumped.scope, 'scenes');
    assert.equal(jumped.sceneId, 'sc1');
    assert.equal(jumped.tab, 'storyboard');
    const watching = watchClipNow(jumped, 's1');
    assert.equal(watching.videosOpen, true);
    assert.equal(watching.focusVideoId, 's1');
    const closed = closeWatchVideos(watching);
    assert.equal(closed.videosOpen, false);
    const tabbed = applyStudioTabNavigation(selectStudioScope(closed, 'full'), 'preview');
    assert.equal(tabbed.scope, 'scenes');
    assert.equal(tabbed.tab, 'preview');
    assert.equal(openWatchVideos(tabbed).videosOpen, true);
  });

  it('renders the Scenes switcher, Full Movie label, and Watch Videos drawer', () => {
    const switcher = renderToStaticMarkup(
      createElement(StudioViewSwitcher, {
        scope: 'scenes',
        fullLabel: 'Full Movie',
        scenes: listProjectScenes(movie),
        selectedSceneId: 'sc1',
        videoCount: 3,
        onScope: () => undefined,
        onScene: () => undefined,
        onWatchVideos: () => undefined,
      })
    );
    assert.match(switcher, /Scenes/);
    assert.match(switcher, /Full Movie/);
    assert.match(switcher, /Watch Videos \(3\)/);
    assert.match(switcher, /Scene 1/);
    assert.match(switcher, /Scene 2/);

    const drawer = renderToStaticMarkup(
      createElement(WatchVideosDrawer, {
        open: true,
        fullLabel: 'Full Movie',
        library: buildProjectVideoLibrary(movie),
        onClose: () => undefined,
        onWatchInScreeningRoom: () => undefined,
        onJumpToScene: () => undefined,
        onJumpToAnimate: () => undefined,
      })
    );
    assert.match(drawer, /All Project Videos/);
    assert.match(drawer, /Full Movie renders/);
    assert.match(drawer, /Generated scene clips/);
    assert.match(drawer, /Watch in Screening Room/);
    assert.match(drawer, /Jump to Scene/);
    assert.match(drawer, /Download MP4/);
    assert.match(drawer, /<video/);

    const emptyDrawer = renderToStaticMarkup(
      createElement(WatchVideosDrawer, {
        open: true,
        fullLabel: 'Full Episode',
        library: buildProjectVideoLibrary({ shots: [] }),
        onClose: () => undefined,
        onWatchInScreeningRoom: () => undefined,
        onJumpToScene: () => undefined,
        onJumpToAnimate: () => undefined,
      })
    );
    assert.match(emptyDrawer, /No videos yet/);
    assert.match(emptyDrawer, /Jump to first shot ready to animate/);
  });
});
