import { homedir } from 'node:os';
import { relative, sep } from 'node:path';
import type { DecidedBy, Disposition, RulesDelta } from '@paseo-review/protocol';
import { SCOPE_ORDER, stateText, type AttrEvaluator, type AttrName, type AttrState, type AttrStates, type FileScope, type RuleLine } from './attrs.ts';
import { LOCKFILES } from './classify.ts';
import { findMarker } from './markers.ts';

export interface TriageInput {
  path: string;
  /** The first few KB of the file (head side, or base side for deletions), for marker detection. */
  head?: string;
}

export interface TriageDecision {
  generated: boolean;
  disposition: Disposition;
  decidedBy: DecidedBy;
}

type ScopeStates = Record<FileScope, Map<string, AttrStates>>;

interface Provenance {
  rules: RuleLine[];
  matches: Map<RuleLine, Set<string>>;
}

export class Triage {
  private readonly ev: AttrEvaluator;
  constructor(ev: AttrEvaluator) {
    this.ev = ev;
  }

  /**
   * Decides every file. `source` is the commit whose .gitattributes apply (the merge base).
   * `overrides` are this-review-only choices, which beat every rule.
   */
  async decide(files: TriageInput[], source: string, overrides: ReadonlyMap<string, 'show' | 'skip'> = new Map()): Promise<Map<string, TriageDecision>> {
    const paths = files.map((f) => f.path);
    const states = await this.states(paths, source);
    const rules = (await Promise.all(SCOPE_ORDER.map((s) => this.ev.ruleLines(s, source)))).flat();
    const provenance: Provenance = { rules, matches: await this.ev.matches(rules, paths) };
    const decisions = new Map<string, TriageDecision>();
    for (const file of files) decisions.set(file.path, this.decideOne(file, states, overrides, provenance));
    return decisions;
  }

  /**
   * When a change edits .gitattributes, its edits do not apply to its own review. This lists the files
   * whose disposition those edits would change, so the reviewer can see what the change is asking for.
   */
  async rulesDelta(files: TriageInput[], current: Map<string, TriageDecision>, mergeBase: string, headTree: string): Promise<RulesDelta[]> {
    const paths = files.map((f) => f.path);
    const states = await this.states(paths, mergeBase);
    states.shared = await this.ev.evaluate('shared', paths, headTree);
    const delta: RulesDelta[] = [];
    for (const file of files) {
      const withChange = this.decideOne(file, states, new Map(), undefined).disposition;
      const now = current.get(file.path)?.disposition;
      if (now && now !== withChange) delta.push({ path: file.path, current: now, withChange });
    }
    return delta;
  }

  private async states(paths: string[], source: string): Promise<ScopeStates> {
    const [mine, shared, global] = await Promise.all(SCOPE_ORDER.map((s) => this.ev.evaluate(s, paths, source)));
    return { mine: mine!, shared: shared!, global: global! };
  }

  private decideOne(file: TriageInput, states: ScopeStates, overrides: ReadonlyMap<string, 'show' | 'skip'>, prov: Provenance | undefined): TriageDecision {
    const marker = file.head === undefined ? undefined : findMarker(file.head);
    const lockfile = LOCKFILES.has(file.path.slice(file.path.lastIndexOf('/') + 1));
    const lg = this.strongest(states, file.path, 'linguist-generated');
    const lgOn = lg !== undefined && (lg.state.kind === 'set' || (lg.state.kind === 'value' && lg.state.value === 'true'));
    const lgOff = lg !== undefined && !lgOn && (lg.state.kind === 'unset' || (lg.state.kind === 'value' && lg.state.value === 'false'));
    const generated = lgOn || (!lgOff && (marker !== undefined || lockfile));

    const override = overrides.get(file.path);
    if (override) return { generated, disposition: override === 'show' ? 'shown' : 'skipped', decidedBy: { kind: 'override', value: override } };

    const review = this.strongest(states, file.path, 'review');
    if (review?.state.kind === 'value' && (review.state.value === 'show' || review.state.value === 'skip')) {
      return { generated, disposition: review.state.value === 'show' ? 'shown' : 'skipped', decidedBy: this.attribute(review, file.path, 'review', prov) };
    }
    if (lg && (lgOn || lgOff)) {
      return { generated, disposition: lgOn ? 'skipped' : 'shown', decidedBy: this.attribute(lg, file.path, 'linguist-generated', prov) };
    }
    if (marker !== undefined) return { generated, disposition: 'skipped', decidedBy: { kind: 'marker', text: marker } };
    if (lockfile) return { generated, disposition: 'skipped', decidedBy: { kind: 'lockfile' } };
    return { generated, disposition: 'shown', decidedBy: { kind: 'default' } };
  }

  /** The strongest scope that says anything about this attribute for this path. */
  private strongest(states: ScopeStates, path: string, name: AttrName): { scope: FileScope; state: AttrState } | undefined {
    for (const scope of SCOPE_ORDER) {
      const state = states[scope].get(path)?.[name];
      if (state) return { scope, state };
    }
    return undefined;
  }

  private attribute(hit: { scope: FileScope; state: AttrState }, path: string, name: AttrName, prov: Provenance | undefined): DecidedBy {
    const line = prov?.rules
      .filter((r) => r.scope === hit.scope && name in r.attrs && prov.matches.get(r)?.has(path))
      .sort((a, b) => a.rank - b.rank)
      .at(-1);
    return {
      kind: 'attribute',
      attribute: name,
      value: stateText(hit.state),
      scope: hit.scope,
      file: line ? this.displayPath(line.file) : hit.scope === 'shared' ? '.gitattributes' : hit.scope === 'mine' ? '.git/info/attributes' : '~/.config/git/attributes',
      ...(line ? { pattern: line.pattern, line: line.line } : {}),
    };
  }

  /** Repository-relative inside the repository, ~-relative under the home directory. */
  displayPath(file: string): string {
    if (!file.startsWith(sep)) return file;
    const inRepo = relative(this.ev.repo.root, file);
    if (!inRepo.startsWith('..')) return inRepo;
    const inCommon = relative(this.ev.repo.commonDir, file);
    if (!inCommon.startsWith('..')) return `.git/${inCommon}`;
    const inHome = relative(homedir(), file);
    return inHome.startsWith('..') ? file : `~/${inHome}`;
  }
}
