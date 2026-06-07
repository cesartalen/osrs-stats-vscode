import {
  commands,
  ConfigurationTarget,
  EventEmitter,
  ExtensionContext,
  TreeDataProvider,
  TreeItem,
  TreeItemCollapsibleState,
  window,
  workspace,
} from 'vscode';

const API = 'https://api.wiseoldman.net/v2';

const config = () => workspace.getConfiguration('osrs');

const username = () => config().get<string>('username', '').trim();

const setUsername = async () => {
  const value = await window.showInputBox({
    title: 'OSRS Username',
    prompt: 'Your OSRS name..',
    value: username(),
    ignoreFocusOut: true,
    validateInput: v => (v.trim() ? undefined : 'Username cannot be empty.'),
  });

  if (value === undefined) {
    return;
  }

  await config().update('username', value.trim(), ConfigurationTarget.Global);
};

type Mode = 'now' | 'day' | 'week';

type Group<T> = Record<string, { metric: string } & T>;

type Snapshot = {
  skills: Group<{ level: number; experience: number }>;
  bosses: Group<{ kills: number }>;
  activities: Group<{ score: number }>;
};
type Player = { latestSnapshot: { data: Snapshot } };

type Delta = { gained: number; start: number; end: number };
type Gains = {
  data: {
    skills: Group<{ experience: Delta; level: Delta }>;
    bosses: Group<{ kills: Delta }>;
    activities: Group<{ score: Delta }>;
  };
};

type TreeNode = {
  label: string;
  description?: string;
  children?: TreeNode[];
  expanded?: boolean;
};

const pretty = (metric: string) =>
  metric.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const row = (metric: string, description: string): TreeNode => ({
  label: pretty(metric),
  description,
});

const sections = (entries: TreeNode[]): TreeNode[] =>
  entries.filter(s => (s.children?.length ?? 0) > 0);

const loadStats = async (): Promise<TreeNode[]> => {
  const res = await fetch(`${API}/players/${encodeURIComponent(username())}`);
  const { latestSnapshot: { data } } = (await res.json()) as Player;

  return sections([
    {
      label: 'Skills',
      expanded: true,
      children: Object.values(data.skills).map(s =>
        row(s.metric, `lvl ${s.level} · ${s.experience.toLocaleString()} xp`)),
    },
    {
      label: 'Bosses',
      children: Object.values(data.bosses)
        .filter(b => b.kills > 0)
        .map(b => row(b.metric, `${b.kills} kc`)),
    },
    {
      label: 'Activities',
      children: Object.values(data.activities)
        .filter(a => a.score > 0)
        .map(a => row(a.metric, `${a.score}`)),
    },
  ]);
};

const loadGains = async (period: 'day' | 'week'): Promise<TreeNode[]> => {
  const res = await fetch(`${API}/players/${encodeURIComponent(username())}/gained?period=${period}`);
  const { data } = (await res.json()) as Gains;

  return sections([
    {
      label: 'Skills',
      expanded: true,
      children: Object.values(data.skills)
        .filter(s => s.experience.gained > 0)
        .map(s => row(s.metric, `+${s.experience.gained.toLocaleString()} xp`)),
    },
    {
      label: 'Bosses',
      children: Object.values(data.bosses)
        .filter(b => b.kills.gained > 0)
        .map(b => row(b.metric, `+${b.kills.gained} kc`)),
    },
    {
      label: 'Activities',
      children: Object.values(data.activities)
        .filter(a => a.score.gained > 0)
        .map(a => row(a.metric, `+${a.score.gained}`)),
    },
  ]);
};

const collapsibleState = (node: TreeNode): TreeItemCollapsibleState => {
  if (!node.children) {
    return TreeItemCollapsibleState.None;
  }
  return node.expanded
    ? TreeItemCollapsibleState.Expanded
    : TreeItemCollapsibleState.Collapsed;
};

class Provider implements TreeDataProvider<TreeNode> {
  private readonly _change = new EventEmitter<void>();
  public readonly onDidChangeTreeData = this._change.event;
  private nodes: TreeNode[] = [];

  constructor(private readonly mode: Mode) {}

  public refresh = async (): Promise<void> => {
    try {
      this.nodes = this.mode === 'now' ? await loadStats() : await loadGains(this.mode);
    } catch (err) {
      this.nodes = [];
      void window.showErrorMessage(`OSRS: failed to load stats. ${err}`);
    }
    this._change.fire();
  };

  public getTreeItem = (node: TreeNode): TreeItem => {
    const item = new TreeItem(node.label, collapsibleState(node));
    item.description = node.description;
    return item;
  };

  public getChildren = (node?: TreeNode): TreeNode[] =>
    node ? node.children ?? [] : this.nodes;
}

export function activate(ctx: ExtensionContext) {
  const providers: Record<string, Provider> = {
    osrsNow: new Provider('now'),
    osrsDay: new Provider('day'),
    osrsWeek: new Provider('week'),
  };

  for (const [id, provider] of Object.entries(providers)) {
    ctx.subscriptions.push(window.registerTreeDataProvider(id, provider));
    void provider.refresh();
  }

  const refreshAll = () => Object.values(providers).forEach(p => void p.refresh());

  ctx.subscriptions.push(
    commands.registerCommand('osrs.refresh', refreshAll),
    commands.registerCommand('osrs.setUsername', setUsername),
    workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('osrs.username')) {
        refreshAll();
      }
    }),
  );
}
