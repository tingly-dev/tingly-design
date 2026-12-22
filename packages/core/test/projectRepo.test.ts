import { describe, expect, it } from 'vitest';
import { GIT_LOCAL, gitLocalPath, projectRepo } from '../src';

describe('projectRepo: a project keeps its own repository', () => {
  const project = '/home/me/.tingly-design/projects/poster';

  it('no repository anywhere: none', () => {
    expect(projectRepo(project, null)).toEqual({ repo: null, outer: null });
  });

  it('the project folder is the top of its own repository: own', () => {
    expect(projectRepo(project, { top: project, gitDir: project + '/.git' })).toEqual({ repo: project, outer: null });
  });

  it('a repository above the project (the projects folder, a home folder, a code repository) is never used', () => {
    for (const top of ['/home/me/.tingly-design/projects', '/home/me', '/']) {
      expect(projectRepo(project, { top, gitDir: top.replace(/\/$/, '') + '/.git' })).toEqual({ repo: null, outer: top });
    }
  });

  it('a .git file pointing at another repository (a worktree, a moved git folder) is not the project’s own', () => {
    expect(projectRepo(project, { top: project, gitDir: '/home/me/code/.git' })).toEqual({ repo: null, outer: project });
    expect(projectRepo(project, { top: project, gitDir: '/home/me/code/.git/worktrees/poster' })).toEqual({ repo: null, outer: project });
  });

  it('a git folder inside the project but not at its top still counts as its own', () => {
    expect(projectRepo(project, { top: project, gitDir: project + '/.git/' })).toEqual({ repo: project, outer: null });
  });

  it('a sibling whose name starts with the project’s is not inside it', () => {
    expect(projectRepo(project, { top: project, gitDir: project + '-old/.git' })).toEqual({ repo: null, outer: project });
  });

  it('Windows paths compare with either slash and any letter case', () => {
    expect(projectRepo('C:\\Users\\me\\poster', { top: 'c:/Users/me/poster', gitDir: 'C:/Users/me/poster/.git' })).toEqual({ repo: 'C:\\Users\\me\\poster', outer: null });
    expect(projectRepo('C:\\Users\\me\\poster', { top: 'C:/Users/me', gitDir: 'C:/Users/me/.git' })).toEqual({ repo: null, outer: 'C:/Users/me' });
  });
});

describe('GIT_LOCAL: what is never committed', () => {
  it('lists the local state and tells a path apart', () => {
    expect(GIT_LOCAL).toContain('.history/');
    expect(GIT_LOCAL).toContain('.claude-session.json');
    expect(gitLocalPath('.history/versions/a.json')).toBe(true);
    expect(gitLocalPath('renders/a.mp4')).toBe(true);
    expect(gitLocalPath('.transcript.jsonl')).toBe(true);
    expect(gitLocalPath('tabs/main.md')).toBe(false);
    expect(gitLocalPath('rendersx/a')).toBe(false);
  });
});
