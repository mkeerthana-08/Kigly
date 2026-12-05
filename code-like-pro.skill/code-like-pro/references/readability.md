# Readability Standard: Code a Beginner Can Read

**The stranger test.** Someone who has never seen this project, and is
new to programming, reads each function from top to bottom and can say in
plain English what it does and why. If they cannot, rewrite the code, not
just the comments.

## 1. Names carry the meaning
- Use full words: `remaining_attempts`, not `ra` or `rem_att`.
- Functions are verb + noun: `send_welcome_email`, `find_overdue_invoices`.
- Booleans read like yes/no questions: `is_expired`, `has_access`,
  `can_retry`. Never `flag`, `status2`, `check`.
- Collections are plural, single items are singular: `for user in users`.
- Include units when it matters: `timeout_seconds`, `price_in_cents`.
- Avoid vague names: `tmp`, `val`, `res`, `obj`, `thing`, `stuff`, `foo`.
- One word per idea across the project (do not mix `fetch`, `get`,
  `retrieve` for the same action).
- Allowed short names: `i`, `j` for simple loop counters, `e` for a caught
  exception, and well-known math symbols in math code.

## 2. Functions read like a story
- The top-level function is a short list of steps, each a well-named call:
  ```python
  def process_order(order):
      """Check an order, charge the customer, ship it, and send a receipt."""
      check_order_is_valid(order)
      payment = charge_customer(order)
      shipment = create_shipment(order)
      send_confirmation_email(order.customer, payment, shipment)
  ```
- One job per function; aim for 20 lines or fewer, hard stop near 40.
- At most 3 levels of nesting. Use early returns (guard clauses) first:
  ```python
  if not user.is_active:
      return None
  ```
- Fewer than 5 parameters; group related ones into an object.

## 3. Make conditions and math speak
Give a complex condition a name instead of leaving it as a puzzle.

Hard to read:
```python
if u.age > 17 and u.country in allowed and not u.banned:
```
Reads like English:
```python
is_adult = user.age >= MINIMUM_ADULT_AGE
lives_in_allowed_country = user.country in allowed_countries
is_in_good_standing = not user.is_banned
if is_adult and lives_in_allowed_country and is_in_good_standing:
```
Replace magic numbers with named constants (`MINIMUM_ADULT_AGE = 18`,
`MAX_LOGIN_ATTEMPTS = 3`).

## 4. No cleverness
- One idea per line. No chained tricks, no dense one-liners.
- No nested comprehensions or ternaries inside ternaries; use a plain loop.
- No hidden side effects; a function named `get_x` must not change things.
- Prefer boring, obvious code over short code.
  ```python
  # Hard: totals = [sum(v for v in r if v) for r in rows if r]
  # Clear:
  row_totals = []
  for row in rows:
      if not row:
          continue
      row_totals.append(sum(value for value in row if value))
  ```

## 5. Comments and docstrings that help a beginner
- Every file starts with a one or two line plain-language header: what
  this file is for.
- Every non-trivial function has a one-line docstring saying WHAT it does
  (in plain words) and, when not obvious, what it returns or raises.
- Longer functions get short step comments that name the stage, such as
  `# Step 2: remove users who are not active`.
- Comments explain WHY (the reason, the business rule, the workaround) and
  name the steps. Never restate the line:
  `i += 1  # add one to i` is noise.
- Explain any unavoidable tricky part (regex, bit math, performance hack)
  in plain English right above it, with an example input and output.

## 6. Layout
- Consistent formatting from the project's formatter (black, prettier,
  gofmt). Lines under about 100 characters.
- Blank lines separate steps. Related code stays together; public
  functions first, helpers below.
- Keep file and folder names obvious: `email_sender.py`, not `utils2.py`.

## 7. Error messages are plain English too
Say what went wrong and what to do:
`"Could not open settings.json: file not found. Create it from settings.example.json."`
not `"Error 5"`.

## 8. When the person is a beginner (or asks to learn)
- After the code, explain the flow in plain English, step by step, with a
  tiny example of input and output.
- Define a technical term the first time it appears.
- Show how to run it and what output they should see.
- Do not dumb down the code itself; make it clear, not childish.

## Self-check before delivering
- Could a beginner say what each function does after reading its name,
  docstring and body?
- Is any line a puzzle? Name it, split it, or explain it.
- Is anything abbreviated, vague, or clever for no reason?
- Run `scripts/check_readability.py` on Python files and fix the warnings
  (or add `readability:ignore` on a line where the warning is wrong).
