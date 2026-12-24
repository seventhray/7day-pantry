# The settings of the live server, for the scripts that look after it. Sourced from the project's folder. What is set
# already stays as it is: tests give their own.
while IFS="=" read -r name value; do
  [ -n "${!name+set}" ] || export "$name=${value/#\~\//$HOME/}"
done < <(grep -E "^LIST_[A-Z_]+=" "$(dirname "${BASH_SOURCE[0]}")/../deploy/live.env")
# notify <title> <text>: an alert, where there is a program for it (LIST_NOTIFY). Tests have none (LIST_NO_UNITS).
notify() { [ -n "${LIST_NO_UNITS:-}" ] || [ -z "${LIST_NOTIFY:-}" ] || "$LIST_NOTIFY" "$1" "$2"; }
