use super::*;

pub struct Calculator;
impl Plugin for Calculator {
    fn id(&self) -> &str {
        "calculator"
    }
    fn name(&self) -> &str {
        "Calculator"
    }

    fn icon(&self) -> &str {
        "calculator"
    }
    fn description(&self) -> &str {
        "Calculate expressions and copy answers from search."
    }
    fn fields(&self) -> Vec<Field> {
        vec![
            Field::toggle("Calculation", "auto", "Automatic calculation", true),
            Field::new(
                "Calculation",
                "prefix",
                "Calculation prefix",
                Control::Text,
                "=",
            ),
            Field::toggle("Calculation", "errors", "Show expression errors", true),
            Field::select(
                "Number Formatting",
                "precision",
                "Decimal places",
                &["Automatic", "Fixed"],
            ),
            Field::new(
                "Number Formatting",
                "digits",
                "Fixed decimal places",
                Control::Number { min: 0, max: 12 },
                "2",
            ),
            Field::toggle("Number Formatting", "group", "Thousands separator", false),
            Field::toggle("Number Formatting", "trim", "Trim trailing zeros", true),
            Field::select(
                "Number Formatting",
                "separator",
                "Decimal separator",
                &["Period", "Comma"],
            ),
            Field::select(
                "Clipboard",
                "copy",
                "Copy format",
                &["Result only", "Expression only", "Expression and result"],
            ),
            Field::toggle("Clipboard", "formatted", "Copy formatted numbers", false),
            Field::select(
                "Clipboard",
                "after",
                "After copying",
                &["Keep Beam open", "Hide Beam"],
            ),
        ]
    }
    fn validate(&self, key: &str, value: &str) -> Result<(), String> {
        if key == "prefix"
            && (value.len() != 1
                || !value.starts_with(|c: char| c.is_ascii_punctuation() && !"+-*/().".contains(c)))
        {
            return Err("Choose one punctuation mark such as = or #.".into());
        }
        Ok(())
    }
    fn commands(&self) -> Vec<CommandSetting> {
        vec![CommandSetting {
            id: "beam.calculator/evaluate".into(),
            name: "Calculate expression".into(),
            options: CommandOptions {
                alias: "calc".into(),
                enabled: true,
            },
        }]
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if scope != SearchScope::All {
            return;
        }
        let options = &config.options;
        let command = &options.commands["beam.calculator/evaluate"];
        if !command.enabled {
            return;
        }
        let alias = command.argument(query);
        let explicit = alias.or_else(|| query.strip_prefix(options.get("calculator", "prefix")));
        if explicit.is_none() && options.get("calculator", "auto") != "true" {
            return;
        }
        let expression = explicit.unwrap_or(query).trim();
        let Some(answer) = calculate(expression, explicit.is_some()) else {
            return;
        };
        let label = match options.get("calculator", "copy") {
            "Expression only" => "Copy Expression",
            "Expression and result" => "Copy Both",
            _ => "Copy Result",
        };
        let mut row = self.row("evaluate", query, expression, label);
        row.kind = RowKind::Instant;
        row.version = config.revision;
        row.exact = alias.is_some();
        match answer {
            Ok(value) => row.name = format_number(&value, options),
            Err(message) => {
                if options.get("calculator", "errors") != "true" {
                    return;
                }
                row.name = message.into();
                row.actions.clear();
            }
        }
        rows.push(row)
    }
    fn run(&self, config: &Config, request: &Invocation) -> Result<Effect, String> {
        let options = &config.options;
        let expression = options.commands["beam.calculator/evaluate"]
            .argument(&request.query)
            .or_else(|| {
                request
                    .query
                    .strip_prefix(options.get("calculator", "prefix"))
            })
            .unwrap_or(&request.query)
            .trim();
        let raw = calculate(expression, true)
            .and_then(Result::ok)
            .ok_or("Expression unavailable")?;
        let result = if options.get("calculator", "formatted") == "true" {
            format_number(&raw, options)
        } else {
            raw
        };
        let text = match options.get("calculator", "copy") {
            "Expression only" => expression.into(),
            "Expression and result" => format!("{expression} = {result}"),
            _ => result,
        };
        Ok(Effect::Copy {
            text,
            hide: options.get("calculator", "after") == "Hide Beam",
        })
    }
}

fn format_number(raw: &str, options: &Options) -> String {
    let get = |key: &str| options.get("calculator", key);
    let mut value = raw.to_string();
    if get("precision") == "Fixed" {
        let digits = get("digits").parse::<usize>().unwrap_or(2).min(12);
        value = format!("{:.*}", digits, raw.parse::<f64>().unwrap());
        if get("trim") == "true" && value.contains('.') {
            value = value.trim_end_matches('0').trim_end_matches('.').to_owned();
        }
        if value.starts_with('-') && value.chars().all(|c| "-0.".contains(c)) {
            value.remove(0);
        }
    }
    let comma = get("separator") == "Comma";
    let (whole, fraction) = value.split_once('.').unwrap_or((&value, ""));
    let mut result = String::new();
    if whole.starts_with('-') {
        result.push('-')
    }
    let digits = whole.trim_start_matches('-');
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && get("group") == "true" && (digits.len() - i) % 3 == 0 {
            result.push(if comma { '.' } else { ',' })
        }
        result.push(c)
    }
    if !fraction.is_empty() {
        result.push(if comma { ',' } else { '.' });
        result.push_str(fraction)
    }
    result
}

#[tauri::command]
#[specta::specta]
pub fn preview_calculation(
    registry: tauri::State<Registry>,
    expression: String,
) -> Result<String, String> {
    if expression.chars().count() > 256 {
        return Err("Expression too long".into());
    }
    let config = registry.config.read().unwrap();
    let text = expression.trim();
    let text = config.options.commands["beam.calculator/evaluate"]
        .argument(text)
        .or_else(|| text.strip_prefix(config.options.get("calculator", "prefix")))
        .unwrap_or(text);
    let answer = calculate(text.trim(), true).ok_or("Enter an expression")??;
    Ok(format_number(&answer, &config.options))
}

#[cfg(test)]
fn evaluate(query: &str) -> Option<Result<String, &'static str>> {
    calculate(
        query.strip_prefix('=').unwrap_or(query).trim(),
        query.starts_with('='),
    )
}

fn calculate(text: &str, explicit: bool) -> Option<Result<String, &'static str>> {
    if !explicit {
        if !text
            .bytes()
            .all(|b| b.is_ascii_digit() || b".+-*/() \t".contains(&b))
        {
            return None;
        }
        // Ambiguous dates should stay ordinary searches.
        for sep in ['-', '/'] {
            let parts: Vec<_> = text.split(sep).collect();
            if parts.len() == 3
                && parts
                    .iter()
                    .all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
                && (parts[0].len() == 4
                    || parts[2].len() == 4
                    || parts.iter().all(|v| v.len() == 2))
            {
                return None;
            }
        }
    }
    let mut parser = Parser {
        rest: text,
        binary: false,
    };
    let result = parser.expression(0).and_then(|number| {
        if !parser.rest.trim().is_empty() {
            return Err("Incomplete expression");
        }
        // Limit floating point display noise while retaining small numbers.
        let rounded = format!("{number:.14e}")
            .parse::<f64>()
            .map_err(|_| "Invalid number")?;
        if !rounded.is_finite() {
            return Err("Number out of range");
        }
        Ok(if rounded == 0. {
            "0".into()
        } else {
            rounded.to_string()
        })
    });
    (explicit || (parser.binary && result.is_ok())).then_some(result)
}

// Input is bounded by Beam's 256-character query limit.
struct Parser<'a> {
    rest: &'a str,
    binary: bool,
}
impl Parser<'_> {
    fn expression(&mut self, min: u8) -> Result<f64, &'static str> {
        self.rest = self.rest.trim_start();
        let mut value = if let Some(inner) = self.rest.strip_prefix('(') {
            self.rest = inner;
            let value = self.expression(0)?;
            self.rest = self
                .rest
                .trim_start()
                .strip_prefix(')')
                .ok_or("Missing closing parenthesis")?;
            value
        } else if self.rest.starts_with(['-', '+']) {
            let negative = self.rest.starts_with('-');
            self.rest = &self.rest[1..];
            let value = self.expression(3)?;
            if negative {
                -value
            } else {
                value
            }
        } else {
            let end = self
                .rest
                .bytes()
                .take_while(|b| b.is_ascii_digit() || *b == b'.')
                .count();
            let number = self.rest[..end]
                .parse::<f64>()
                .map_err(|_| "Expected a number")?;
            self.rest = &self.rest[end..];
            number
        };
        loop {
            if !value.is_finite() {
                return Err("Number out of range");
            }
            self.rest = self.rest.trim_start();
            let Some(op) = self.rest.bytes().next() else {
                break;
            };
            let precedence = match op {
                b'+' | b'-' => 1,
                b'*' | b'/' => 2,
                _ => break,
            };
            if precedence < min {
                break;
            }
            self.binary = true;
            self.rest = &self.rest[1..];
            let rhs = self.expression(precedence + 1)?;
            value = match op {
                b'+' => value + rhs,
                b'-' => value - rhs,
                b'*' => value * rhs,
                _ if rhs == 0. => return Err("Cannot divide by zero"),
                _ => value / rhs,
            };
        }
        Ok(value)
    }
}

#[test]
fn arithmetic_and_activation() {
    for (query, answer) in [
        ("2*(3+4)", "14"),
        ("=-3", "-3"),
        ("0.1 + 0.2", "0.3"),
        ("8/2*3-1", "11"),
        ("8/2/2", "2"),
    ] {
        assert_eq!(evaluate(query).unwrap().unwrap(), answer);
    }
    for input in ["2026-12-14", "file2", "123", "2+", "1/0"] {
        assert!(evaluate(input).is_none())
    }
    for input in ["=1/0", "=2+", "=(3", "=NaN"] {
        assert!(evaluate(input).unwrap().is_err())
    }
}
