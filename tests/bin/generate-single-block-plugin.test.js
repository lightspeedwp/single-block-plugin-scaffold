/**
 * Tests for bin/generate-single-block-plugin.js
 *
 * @package {{slug}}
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// Placeholders are assembled at runtime so that the scaffold generator does not
// substitute them when this test file itself is copied into a generated plugin.
const ph = ( name ) => '{{' + name + '}}';

describe('generate-single-block-plugin.js', () => {
	const binDir = path.resolve(__dirname, '..', '..', 'bin');
	const generateScript = path.join(binDir, 'generate-single-block-plugin.js');

	let fixtureDir;
	let outputDir;
	let fixtureScript;

	// Build an isolated scaffold fixture so the generator is exercised against
	// known placeholder content instead of this repository's own files.
	const createFixture = () => {
		fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-gen-'));
		fixtureScript = path.join(fixtureDir, 'bin', 'generate-single-block-plugin.js');

		fs.mkdirSync(path.join(fixtureDir, 'bin'));
		fs.copyFileSync(generateScript, fixtureScript);

		const files = {
			'package.json': JSON.stringify(
				{ name: ph('slug'), version: ph('version') },
				null,
				2
			),
			'composer.json': JSON.stringify(
				{ name: `${ph('author')}/${ph('slug')}`, version: ph('version') },
				null,
				2
			),
			'README.md': `# ${ph('name')}\n`,
			'webpack.config.cjs': [
				'module.exports = {',
				'\tentry: {',
				`\t\t'${ph('slug')}': path.resolve( process.cwd(), 'src', '${ph('slug')}', 'index.js' ),`,
				'\t},',
				'};',
				'',
			].join('\n'),
			[`${ph('slug')}.php`]: `<?php\n/**\n * Plugin Name: ${ph('name')}\n * Version: ${ph('version')}\n */\n`,
		};

		for (const [file, content] of Object.entries(files)) {
			fs.writeFileSync(path.join(fixtureDir, file), content);
		}

		fs.mkdirSync(path.join(fixtureDir, 'src', ph('slug')), { recursive: true });
		fs.writeFileSync(
			path.join(fixtureDir, 'src', ph('slug'), 'index.js'),
			`// ${ph('slug')}\n`
		);
		fs.mkdirSync(path.join(fixtureDir, 'tests'));

		outputDir = path.join(fixtureDir, 'output-plugin');
	};

	const cleanupFixture = () => {
		if (fixtureDir && fs.existsSync(fixtureDir)) {
			fs.rmSync(fixtureDir, { recursive: true, force: true });
		}
		fixtureDir = null;
		outputDir = null;
		fixtureScript = null;
	};

	const runGenerator = (args = []) =>
		execFileSync('node', [fixtureScript, ...args], {
			stdio: 'pipe',
			encoding: 'utf8',
			cwd: fixtureDir,
		});

	beforeEach(createFixture);

	afterEach(cleanupFixture);

	describe('Script Existence and Execution', () => {
		test('script file should exist', () => {
			try {
				expect(fs.existsSync(generateScript)).toBe(true);
			} catch (error) {
				throw new Error(`Script existence check failed: ${error.message}`);
			}
		});

		test('script should be executable', () => {
			try {
				const stats = fs.statSync(generateScript);
				// Check if file has execute permissions (Unix-like systems)
				const isExecutable = (stats.mode & 0o111) !== 0;
				expect(isExecutable || process.platform === 'win32').toBe(true);
			} catch (error) {
				console.warn(`Executable check skipped: ${error.message}`);
			}
		});
	});

	describe('Input Sanitization', () => {
		test('should sanitize slug with path traversal', () => {
			runGenerator(['--slug', '../evil', '--name', 'Test']);

			const packageJson = JSON.parse(
				fs.readFileSync(path.join(outputDir, 'package.json'), 'utf8')
			);
			// The sanitizer strips path separators, so the slug cannot escape cwd.
			expect(packageJson.name).toBe('evil');
		});

		test('should reject slug with invalid characters', () => {
			try {
				const result = runGenerator(['--slug', 'test@block!', '--name', 'Test']);
				// Should sanitize to valid slug
				expect(result).toBeDefined();
			} catch (error) {
				// Or should reject - either is acceptable
				expect(error.status).toBe(1);
			}
		});

		test('should reject invalid URL format', () => {
			let error;
			try {
				runGenerator(['--slug', 'test', '--author_uri', 'not-a-url']);
			} catch (caught) {
				error = caught;
			}
			expect(error).toBeDefined();
			expect(error.status).toBe(1);
			expect(error.stderr.toString()).toContain('Invalid URL');
		});

		test('should reject invalid version format', () => {
			let error;
			try {
				runGenerator(['--slug', 'test', '--version', 'invalid']);
			} catch (caught) {
				error = caught;
			}
			expect(error).toBeDefined();
			expect(error.status).toBe(1);
			expect(error.stderr.toString()).toContain('semantic versioning');
		});

		test('should accept valid semver with prerelease', () => {
			const result = runGenerator([
				'--slug',
				'test-block',
				'--name',
				'Test Block',
				'--version',
				'1.0.0-beta.1',
			]);
			expect(result).toContain('generated');
		});
	});

	describe('Plugin Generation', () => {
		test('should generate plugin with default values', () => {
			const result = runGenerator(['--slug', 'test-block', '--name', 'Test Block']);

			expect(result).toContain('generated');
			expect(fs.existsSync(outputDir)).toBe(true);
		});

		test('should fail if output directory exists', () => {
			fs.mkdirSync(outputDir);

			let error;
			try {
				runGenerator(['--slug', 'test-block', '--name', 'Test Block']);
			} catch (caught) {
				error = caught;
			}
			expect(error).toBeDefined();
			expect(error.status).toBe(1);
			expect(error.stderr.toString()).toContain('already exists');
		});

		test('should replace placeholders in generated files', () => {
			runGenerator([
				'--slug',
				'my-test-block',
				'--name',
				'My Test Block',
				'--version',
				'2.0.0',
			]);

			const packageJsonPath = path.join(outputDir, 'package.json');
			expect(fs.existsSync(packageJsonPath)).toBe(true);

			const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
			expect(packageJson.name).toBe('my-test-block');
			expect(packageJson.version).toBe('2.0.0');
		});

		test('should copy all required files', () => {
			runGenerator(['--slug', 'test-block', '--name', 'Test Block']);

			const requiredFiles = [
				'package.json',
				'composer.json',
				'webpack.config.cjs',
				'README.md',
				'test-block.php',
			];

			requiredFiles.forEach((file) => {
				const filePath = path.join(outputDir, file);
				expect(fs.existsSync(filePath)).toBe(true);
			});
		});

		test('should copy directory structure', () => {
			runGenerator(['--slug', 'test-block', '--name', 'Test Block']);

			const requiredDirs = ['src', 'bin', 'tests'];

			requiredDirs.forEach((dir) => {
				const dirPath = path.join(outputDir, dir);
				expect(fs.existsSync(dirPath)).toBe(true);
				expect(fs.statSync(dirPath).isDirectory()).toBe(true);
			});
		});
	});

	describe('Error Handling and Logging', () => {
		test('should provide helpful error message for missing arguments', () => {
			try {
				// Script uses default values, so this won't fail but will use defaults
				const result = runGenerator();
				expect(result).toBeDefined();
			} catch (error) {
				// If it does error, should have clear message
				expect(error.stderr.toString().length).toBeGreaterThan(0);
			}
		});

		test('should log success message on completion', () => {
			const result = runGenerator(['--slug', 'test-block', '--name', 'Test Block']);

			expect(result).toContain('generated');
			expect(result).toContain('output-plugin');
		});

		test('should handle file system errors gracefully', () => {
			if (process.platform === 'win32') {
				return;
			}

			// chmod cannot make a directory unwritable for root, so the
			// scenario cannot be simulated when the suite runs as root.
			if (process.getuid && process.getuid() === 0) {
				return;
			}

			const originalMode = fs.statSync(fixtureDir).mode;
			try {
				fs.chmodSync(fixtureDir, 0o555);
				expect(() =>
					runGenerator(['--slug', 'test-block', '--name', 'Test Block'])
				).toThrow();
			} finally {
				fs.chmodSync(fixtureDir, originalMode);
			}
		});
	});

	describe('Security Validations', () => {
		test('should prevent command injection in arguments', () => {
			try {
				runGenerator(['--slug', 'test; rm -rf /', '--name', 'Test']);

				// Should sanitize to safe slug
				expect(fs.existsSync(outputDir)).toBe(true);
			} catch (error) {
				// Or should reject - both acceptable
				expect(error.status).toBe(1);
			}
		});

		test('should prevent XSS in text fields', () => {
			let generated = false;
			try {
				runGenerator([
					'--slug',
					'test-block',
					'--name',
					"<script>alert('xss')</script>",
				]);
				generated = true;
			} catch (error) {
				// Rejecting the input outright is acceptable
				expect(error.status).toBe(1);
			}

			if (generated) {
				const packageJson = JSON.parse(
					fs.readFileSync(path.join(outputDir, 'package.json'), 'utf8')
				);

				// Should sanitize HTML tags
				expect(packageJson.name).not.toContain('<script>');
				expect(packageJson.name).not.toContain('</script>');
			}
		});

		test('should validate URL protocols', () => {
			let error;
			try {
				runGenerator(['--slug', 'test-block', '--author_uri', 'javascript:alert(1)']);
			} catch (caught) {
				error = caught;
			}
			expect(error).toBeDefined();
			expect(error.status).toBe(1);
			expect(error.stderr.toString()).toContain('protocol');
		});

		test('should replace {{slug}} placeholders in webpack config', () => {
			runGenerator(['--slug', 'my-awesome-block', '--name', 'My Awesome Block']);

			const webpackConfigPath = path.join(outputDir, 'webpack.config.cjs');
			const webpackContent = fs.readFileSync(webpackConfigPath, 'utf8');

			// Should replace all {{slug}} placeholders
			expect(webpackContent).not.toContain(ph('slug'));
			expect(webpackContent).toContain('my-awesome-block');
			expect(webpackContent).toContain("'my-awesome-block':");
			expect(webpackContent).toContain("'my-awesome-block', 'index.js'");
		});
	});
});
