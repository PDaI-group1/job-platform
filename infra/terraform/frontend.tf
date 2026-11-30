resource "aws_amplify_app" "web" {
  name     = local.name
  platform = "WEB"

  custom_rule {
    source = "/<*>"
    target = "/index.html"
    status = "404-200"
  }
}

resource "aws_amplify_branch" "main" {
  app_id      = aws_amplify_app.web.id
  branch_name = "main"
  stage       = "PRODUCTION"
}

locals {
  frontend_url = "https://${aws_amplify_branch.main.branch_name}.${aws_amplify_app.web.default_domain}"
}
