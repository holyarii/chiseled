import { zipSync } from 'fflate'
import { Project } from './project.ts'

export function exportProject(project: Project, original = false) {
  return zipSync(Object.fromEntries(project.paths().map(path => [path, project.read(path, original)!])))
}
