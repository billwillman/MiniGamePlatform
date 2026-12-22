# Compile the browser/server assets once per release, shared by both core images.
variable "RELEASE_PREFIX" { default = "" }
variable "RELEASE_TAG" { default = "" }
variable "APP_ENV" { default = "" }
variable "STAGING_IP" { default = "" }
variable "VITE_PLAYER_ORIGIN" { default = "" }
variable "VITE_GAME_ORIGIN" { default = "" }

group "core" {
  targets = ["api", "realtime"]
}

target "common" {
  context = "."
  dockerfile = "Server/deploy/Dockerfile"
  platforms = ["linux/amd64"]
  args = {
    APP_ENV = APP_ENV
    STAGING_IP = STAGING_IP
    VITE_PLAYER_ORIGIN = VITE_PLAYER_ORIGIN
    VITE_GAME_ORIGIN = VITE_GAME_ORIGIN
  }
}

target "api" {
  inherits = ["common"]
  target = "api"
  tags = ["${RELEASE_PREFIX}-api:${RELEASE_TAG}"]
}

target "realtime" {
  inherits = ["common"]
  target = "realtime"
  tags = ["${RELEASE_PREFIX}-realtime:${RELEASE_TAG}"]
}

target "optimizer" {
  inherits = ["common"]
  target = "optimizer"
  tags = ["${RELEASE_PREFIX}-optimizer:${RELEASE_TAG}"]
}
