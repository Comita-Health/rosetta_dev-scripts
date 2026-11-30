import { renderRunListHtml } from '../utils/render-html.js';
import { job, run } from './fixtures.js';

describe('renderRunListHtml', () => {
  it('renders cancelled jobs and a stale badge', () => {
    const html = renderRunListHtml([
      {
        ...run({
          runId: 'c',
          sha: 'abc',
          status: 'completed',
          conclusion: 'cancelled',
          durationSeconds: undefined,
          hosts: ['admit.dev.comita.app'],
          jobs: [
            job({
              id: 'x',
              name: 'yarn install',
              status: 'completed',
              conclusion: 'cancelled'
            })
          ]
        }),
        eta: null,
        stale: true,
        jobs: [
          {
            ...job({
              id: 'x',
              name: 'yarn install',
              status: 'completed',
              conclusion: 'cancelled'
            }),
            eta: null
          }
        ]
      }
    ]);
    expect(html).toContain('cancelled');
    expect(html).toContain('stale');
    expect(html).toContain('admit.dev.comita.app');
  });

  it('exposes UTC startedAt and local AM/PM on runs and jobs', () => {
    const html = renderRunListHtml([
      {
        ...run({
          runId: 'live',
          startedAt: '2026-11-29T12:00:00.000Z',
          status: 'in_progress',
          conclusion: null,
          jobs: [
            job({
              id: 'test',
              name: 'backend unit',
              status: 'in_progress',
              startedAt: '2026-11-29T12:04:00.000Z'
            }),
            job({ id: 'build', name: 'admissions build', status: 'queued' })
          ]
        }),
        eta: null,
        stale: false,
        jobs: [
          {
            ...job({
              id: 'test',
              name: 'backend unit',
              status: 'in_progress',
              startedAt: '2026-11-29T12:04:00.000Z'
            }),
            eta: null
          },
          { ...job({ id: 'build', name: 'admissions build' }), eta: null }
        ]
      }
    ]);
    expect(html).toContain('datetime="2026-11-29T12:00:00.000Z"');
    expect(html).toContain('datetime="2026-11-29T12:04:00.000Z"');
    expect(html).toContain('class="local-start"');
    expect(html).toContain('hour12:true');
    expect(html.match(/class="local-start"/g)?.length).toBe(2);
  });

  it('shows an empty state', () => {
    const html = renderRunListHtml([]);
    expect(html).toContain('No runs yet');
  });

  it('escapes HTML in job names and shows the job graph', () => {
    const html = renderRunListHtml([
      {
        ...run({
          runId: 'live',
          status: 'in_progress',
          conclusion: null,
          currentStep: 'backend unit',
          jobs: [
            job({
              id: 'lint',
              name: 'backend lint <script>',
              status: 'completed',
              conclusion: 'success',
              durationSeconds: 14
            }),
            job({
              id: 'test',
              name: 'backend unit + coverage gate',
              status: 'in_progress',
              startedAt: '2026-11-29T12:04:00.000Z'
            }),
            job({ id: 'build', name: 'admissions build', status: 'queued' })
          ]
        }),
        eta: {
          expectedSeconds: 600,
          remainingSeconds: 240,
          sampleSize: 3,
          basis: 'groups'
        },
        stale: false,
        jobs: [
          {
            ...job({
              id: 'lint',
              name: 'backend lint <script>',
              status: 'completed',
              conclusion: 'success',
              durationSeconds: 14
            }),
            eta: null
          },
          {
            ...job({
              id: 'test',
              name: 'backend unit + coverage gate',
              status: 'in_progress',
              startedAt: '2026-11-29T12:04:00.000Z'
            }),
            eta: {
              expectedSeconds: 180,
              remainingSeconds: 60,
              sampleSize: 3,
              basis: 'groups'
            }
          },
          { ...job({ id: 'build', name: 'admissions build' }), eta: null }
        ]
      }
    ]);
    expect(html).toContain('backend lint &lt;script&gt;');
    expect(html).not.toContain('backend lint <script>');
    expect(html).toContain('backend unit + coverage gate');
    expect(html).toContain('admissions build');
    expect(html).toContain('queued');
    expect(html).toContain('~1m 00s left');
    expect(html).not.toContain('http-equiv="refresh"');
    expect(html).toContain("new WebSocket(proto+'://'+location.host+'/ws')");
    expect(html).toContain('live /ws');
  });

  it('nests CloudFormation events under the running deploy job', () => {
    const html = renderRunListHtml([
      {
        ...run({
          runId: 'dep',
          kind: 'sandbox-deploy',
          env: 'dev',
          status: 'in_progress',
          conclusion: null,
          progressNotes: [
            {
              at: '2026-11-29T12:05:00.000Z',
              stackName: 'FrontendTherapy-comita-dev',
              logicalId: 'FrontendSpa',
              status: 'UPDATE_IN_PROGRESS'
            }
          ],
          jobs: [
            job({
              id: 'frontend:therapy',
              name: 'frontend:therapy',
              status: 'in_progress',
              stackNames: ['FrontendTherapy-comita-dev']
            })
          ]
        }),
        eta: null,
        stale: false,
        jobs: [
          {
            ...job({
              id: 'frontend:therapy',
              name: 'frontend:therapy',
              status: 'in_progress',
              stackNames: ['FrontendTherapy-comita-dev']
            }),
            eta: null
          }
        ]
      }
    ]);
    expect(html).toContain('FrontendSpa');
    expect(html).toContain('UPDATE_IN_PROGRESS');
    expect(html).toContain('sandbox-deploy');
  });

  it('marks skipped fail-fast jobs', () => {
    const html = renderRunListHtml([
      {
        ...run({
          runId: 'fail',
          status: 'completed',
          conclusion: 'failure',
          jobs: [
            job({
              id: 'zones',
              name: 'HostedZones',
              status: 'completed',
              conclusion: 'failure'
            }),
            job({
              id: 'backend',
              name: 'backend stacks',
              status: 'skipped',
              conclusion: 'skipped'
            })
          ]
        }),
        eta: null,
        stale: false,
        jobs: [
          {
            ...job({
              id: 'zones',
              name: 'HostedZones',
              status: 'completed',
              conclusion: 'failure'
            }),
            eta: null
          },
          {
            ...job({
              id: 'backend',
              name: 'backend stacks',
              status: 'skipped',
              conclusion: 'skipped'
            }),
            eta: null
          }
        ]
      }
    ]);
    expect(html).toContain('skipped');
    expect(html).toContain('failure');
  });
});
