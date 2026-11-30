# Check travel-map photos against _data/travel.yml.
#
# Works out every place's photo folder with the same rules as
# _includes/us_visited_states_map.html, counts the photos the site will pick up,
# and flags anything that will silently not show.
#
# Usage (from anywhere; any Ruby works, the macOS system one included):
#   ruby .claude/skills/add-travel-photos/scripts/gallery_check.rb
#   ruby .claude/skills/add-travel-photos/scripts/gallery_check.rb --site _site
#
# --site DIR also reads the built /beyond/ page in DIR and checks that its map
# data lists the same photos, and that each one has its 480px WebP thumbnail.
#
# Exit status: 0 when nothing is wrong, 1 when there are errors (warnings alone
# do not fail it).

require 'yaml'
require 'json'

ROOT = File.expand_path('../../../..', __dir__)
GALLERY = 'assets/img/gallery/'
# Same list as _includes/travel_photos_json.html. Case-sensitive, as there.
EXTS = %w[.jpg .jpeg .png .JPG .JPEG .PNG].freeze
# Hover-card cap, hard-coded in assets/js/travel_map.js. `hover_photo_limit`
# in travel.yml is passed to the page but nothing reads it.
SPREAD_MAX = 12

site = nil
args = ARGV.dup
until args.empty?
  a = args.shift
  case a
  when '--site' then site = args.shift or abort('--site needs a directory')
  when '-h', '--help'
    puts File.read(__FILE__)[/\A(#.*\n)+/].gsub(/^# ?/, '')
    exit 0
  else abort "unknown argument: #{a} (try --help)"
  end
end

tm = YAML.load_file(File.join(ROOT, '_data/travel.yml'))
state_names = YAML.load_file(File.join(ROOT, '_data/us_states.yml'))

errors = []
warnings = []

# Liquid builds each path as text and then replaces spaces with hyphens.
def folder(*parts)
  (GALLERY + parts.map { |p| "#{p}/" }.join).tr(' ', '-')
end

def photos_in(dir)
  full = File.join(ROOT, dir)
  return nil unless File.directory?(full)

  Dir.children(full).select { |f| File.file?(File.join(full, f)) && EXTS.include?(File.extname(f)) }.sort
end

places = []
us_name = tm['us_country'] || 'United States'

(tm['visited_states'] || []).each do |st|
  code = st['code'].to_s
  name = state_names[code]
  errors << "visited state #{code.inspect} is not a code in _data/us_states.yml" unless name
  if %w[AK HI].include?(code)
    warnings << "#{code} is outside the USA view's lower-48 framing; it shows only in the World view or when panned to"
  end
  places << { label: "#{name || code} (#{code})", kind: 'state', dir: folder(us_name, name || code),
              site: ['states', ->(e) { e['code'] == code }] }
end

abroad = tm['abroad'] || []
abroad.select { |c| c['shape'] }.each do |c|
  places << { label: "#{c['country']} (whole country)", kind: 'country', dir: folder(c['country']),
              site: ['countries', ->(e) { e['name'] == c['shape'] }] }
end

sw, ne = tm.dig('map', 'world_bounds', 'southwest'), tm.dig('map', 'world_bounds', 'northeast')
city_index = 0
abroad.each do |c|
  (c['cities'] || []).each do |ci|
    dir = if ci['name'] == c['country'] then folder(c['country'])
          elsif ci['region'] then folder(c['country'], ci['region'], ci['name'])
          else folder(c['country'], ci['name'])
          end
    idx = city_index
    places << { label: "#{ci['name']}, #{c['country']}", kind: 'city', dir: dir,
                site: ['places', ->(_e, i) { i == idx }] }
    city_index += 1

    lat, lng = ci['lat'], ci['lng']
    if lat.nil? || lng.nil?
      errors << "#{ci['name']}, #{c['country']}: missing lat/lng in travel.yml"
    elsif sw && ne && !(lat.between?(sw[0], ne[0]) && lng.between?(sw[1], ne[1]))
      warnings << "#{ci['name']} (#{lat}, #{lng}) is outside map.world_bounds #{sw.inspect}..#{ne.inspect}; " \
                  'the World view will not frame it until the bounds are widened'
    end
  end
end

# ------------------------------------------------------------------ disk checks
expected_dirs = places.map { |p| p[:dir] }
places.each do |p|
  files = photos_in(p[:dir])
  p[:disk] = files ? files.size : nil
  next unless files

  full = File.join(ROOT, p[:dir])
  others = Dir.children(full).reject do |f|
    f.start_with?('.') || EXTS.include?(File.extname(f)) || File.directory?(File.join(full, f))
  end
  others.each do |f|
    warnings << "#{p[:dir]}#{f}: #{File.extname(f)} files are not picked up by the map; convert to .jpg"
  end

  files.group_by { |f| File.basename(f, '.*') }.each do |base, group|
    next if group.size < 2

    errors << "#{p[:dir]}: #{group.join(' and ')} both become #{base}-<width>.webp, so one thumbnail overwrites the other"
  end

  if files.size > SPREAD_MAX
    warnings << "#{p[:label]}: #{files.size} photos, but the hover card shows only the first #{SPREAD_MAX} by file name"
  end
  if files.any? && File.exist?(File.join(full, '.gitkeep'))
    warnings << "#{p[:dir]}.gitkeep can be deleted now that the folder has photos"
  end
end

Dir.glob(File.join(ROOT, GALLERY, '**/')).sort.each do |full_dir|
  rel = full_dir.sub("#{ROOT}/", '')
  next if expected_dirs.include?(rel)
  next unless Dir.children(full_dir).any? { |f| EXTS.include?(File.extname(f)) }

  warnings << "#{rel} has photos but no place in travel.yml points at it, so they are not on the map"
end

# ------------------------------------------------------------------ site checks
if site
  page = File.join(File.expand_path(site, Dir.pwd), 'beyond', 'index.html')
  if !File.exist?(page)
    errors << "#{page} not found; build the site first"
  else
    html = File.read(page)
    m = html.match(%r{<script type="?application/json"? id="?travel-map-data"?>(.*?)</script>}m)
    if m.nil?
      errors << "no travel-map-data block in #{page}"
    else
      data = JSON.parse(m[1])
      missing_thumbs = []
      places.each do |p|
        key, match = p[:site]
        list = data[key] || []
        entry = list.each_with_index.find { |e, i| match.arity == 2 ? match.call(e, i) : match.call(e) }&.first
        if entry.nil?
          errors << "#{p[:label]} is not in the built map data (stale build?)"
          next
        end
        p[:site_count] = entry['photos'].size
        if p[:site_count] != (p[:disk] || 0)
          errors << "#{p[:label]}: #{p[:disk] || 0} photos on disk but #{p[:site_count]} in the built page (rebuild?)"
        end
        entry['photos'].each do |ph|
          missing_thumbs << ph['thumb'] unless File.exist?(File.join(File.expand_path(site, Dir.pwd), ph['thumb']))
        end
      end
      unless missing_thumbs.empty?
        warnings << "#{missing_thumbs.size} photo(s) have no 480px WebP in #{site} (ImageMagick not on PATH during the build?); " \
                    "the page falls back to the full-size image. First: #{missing_thumbs.first}"
      end
    end
  end
end

# ----------------------------------------------------------------------- report
w = places.map { |p| p[:label].size }.max.to_i
d = places.map { |p| p[:dir].size }.max.to_i
puts format("%-#{w}s  %-#{d}s  %5s%s", 'PLACE', 'FOLDER', 'DISK', site ? '   SITE' : '')
places.each do |p|
  disk = p[:disk].nil? ? '-' : p[:disk].to_s
  line = format("%-#{w}s  %-#{d}s  %5s", p[:label], p[:dir], disk)
  line += format('  %5s', p[:site_count].nil? ? '?' : p[:site_count]) if site
  puts line
end
puts "\n'-' means the folder does not exist yet."

unless warnings.empty?
  puts "\nWarnings:"
  warnings.each { |m| puts "  - #{m}" }
end
unless errors.empty?
  puts "\nErrors:"
  errors.each { |m| puts "  - #{m}" }
end
puts "\nOK" if errors.empty? && warnings.empty?
exit(errors.empty? ? 0 : 1)
