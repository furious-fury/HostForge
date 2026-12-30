import type { ServiceDTO } from "@/api"

/** Text, so a field can be empty while you type. */
export type BuildText = Record<keyof Pick<ServiceDTO, "root_directory" | "runtime" | "internal_port" | "install_cmd" | "build_cmd" | "start_cmd" | "pre_deploy_command" | "health_check_path" | "public_part" | "compose_file">, string>

export const newBuild: BuildText = { root_directory: "", runtime: "auto", internal_port: "", install_cmd: "", build_cmd: "", start_cmd: "", pre_deploy_command: "", health_check_path: "", public_part: "", compose_file: "" }

/** What the server gets for an empty field. */
export const buildDefaults: Partial<BuildText> = { internal_port: "3000", health_check_path: "/" }

export const buildValue = (key: string, text: string) => text.trim() || (buildDefaults[key as keyof BuildText] ?? "")

export type BuildErrors = Partial<Record<keyof BuildText, string>>

/** A .yml or .yaml file inside the root folder. */
const composeFile = /^(?![/])(?!(.*[/])?[.][.][/])[^\\]+[.]ya?ml$/i

export function buildErrors({ internal_port, health_check_path, runtime, compose_file }: BuildText): BuildErrors {
  const port = Number(buildValue("internal_port", internal_port))
  return {
    ...(!(Number.isInteger(port) && port >= 1 && port <= 65_535) && { internal_port: "Use a number from 1 to 65535." }),
    ...(runtime === "compose" && compose_file.trim() && !composeFile.test(compose_file.trim()) && { compose_file: "Use a .yml or .yaml file inside the root folder." }),
    ...(!buildValue("health_check_path", health_check_path).startsWith("/") && { health_check_path: "Start with a slash, such as /health." }),
  }
}
