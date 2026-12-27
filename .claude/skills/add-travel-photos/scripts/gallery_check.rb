# Check travel-map photos against _data/travel.yml.
#
# Works out every place's photo folder with the same rules as
# _includes/us_visited_states_map.html, counts the photos the site will pick up,
# and flags anything that will silently not show. US cities are listed under
# their state; their photos show with the state's, tagged with the city name.
# Taiwan's counties (`counties:` in travel.yml) are listed under Taiwan, and
# each one must have an outline in assets/json/visited-countries.geojson.
# It also checks that each state symbol's `photo:` in _data/state_symbols.yml
# names a photo of that state.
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
              site: ->(d) { (d['states'] || []).find { |e| e['code'] == code } }, city: '' }

  # A US city's photos sit one folder down and are listed with the state's
  # photos, each tagged with the city name.
  (st['cities'] || []).each do |ci|
    cname = ci['name'].to_s
    places << { label: "  #{cname}, #{code}", kind: 'us-city', dir: folder(us_name, name || code, cname),
                site: ->(d) { (d['states'] || []).find { |e| e['code'] == code } }, city: cname }
    errors << "#{cname}, #{code}: missing lat/lng in travel.yml" if ci['lat'].nil? || ci['lng'].nil?
  end
end

abroad = tm['abroad'] || []
outlines_file = File.join(ROOT, 'assets/json/visited-countries.geojson')
outlines = File.exist?(outlines_file) ? JSON.parse(File.read(outlines_file))['features'].map { |f| f['properties'] } : []
abroad.select { |c| c['shape'] || c['counties'] }.each do |c|
  country = c['country'].to_s
  find_country = ->(d) { (d['countries'] || []).find { |e| e['label'] == country } }
  places << { label: "#{country} (whole country)", kind: 'country', dir: folder(country), site: find_country }
  if c['shape'] && outlines.none? { |o| o['country'].nil? && o['name'] == c['shape'] }
    errors << "#{country}: no outline named #{c['shape'].inspect} in assets/json/visited-countries.geojson; " \
              'run python3 bin/build_country_shapes.py'
  end

  # A county's photos show when its county is hovered, together with the
  # photos of the cities whose `region` is that county.
  counties = (c['counties'] || []).map { |co| co['name'].to_s }
  counties.each do |co|
    places << { label: "  #{co}, #{country}", kind: 'county', dir: folder(country, co), city: '',
                site: ->(d) { (find_country.call(d) || {})['counties'].to_a.find { |e| e['name'] == co } } }
    next if outlines.any? { |o| o['country'] == country && o['name'] == co }

    errors << "#{co}, #{country}: no outline in assets/json/visited-countries.geojson; run python3 bin/build_country_shapes.py"
  end
  (c['cities'] || []).each do |ci|
    next if counties.empty? || ci['name'] == country || counties.include?(ci['region'].to_s)

    warnings << "#{ci['name']}, #{country}: its region #{ci['region'].inspect} is not one of the counties, " \
                "so its photos show on its own pin only, not with a county's photos"
  end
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
                site: ->(d) { (d['places'] || [])[idx] } }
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

  if files.any? && File.exist?(File.join(full, '.gitkeep'))
    warnings << "#{p[:dir]}.gitkeep can be deleted now that the folder has photos"
  end
end

Dir.glob(File.join(ROOT, GALLERY, '**/')).sort.each do |full_dir|
  rel = full_dir.sub("#{ROOT}/", '')
  next if expected_dirs.include?(rel)
  next unless Dir.children(full_dir).any? { |f| EXTS.include?(File.extname(f)) }

  hint = if rel.start_with?(folder(us_name)) && rel.count('/') > folder(us_name).count('/') + 1
           "; add the city under its state's `cities:` (folder name = city name, spaces as hyphens)"
         else
           ''
         end
  warnings << "#{rel} has photos but no place in travel.yml points at it, so they are not on the map#{hint}"
end

# ------------------------------------------------------------ state symbols
# A symbol's `photo:` in _data/state_symbols.yml must name a photo in that
# state's folder or one of its city folders, or the photo does not come first.
symbols_file = File.join(ROOT, '_data/state_symbols.yml')
symbols = File.exist?(symbols_file) ? (YAML.load_file(symbols_file) || {}) : {}
symbols.each do |code, list|
  st = (tm['visited_states'] || []).find { |s| s['code'].to_s == code.to_s }
  warnings << "_data/state_symbols.yml lists #{code}, which is not under visited_states" unless st
  next unless st

  name = state_names[code.to_s] || code.to_s
  dirs = [folder(us_name, name)] + (st['cities'] || []).map { |ci| folder(us_name, name, ci['name'].to_s) }
  files = dirs.flat_map { |d| photos_in(d) || [] }
  (list || []).each do |sym|
    next unless sym['photo']

    unless files.include?(sym['photo'])
      errors << "_data/state_symbols.yml: #{code} #{sym['type']} photo #{sym['photo']} is not in #{dirs.first} or its city folders"
    end
  end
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
        entry = p[:site].call(data)
        if entry.nil?
          errors << "#{p[:label]} is not in the built map data (stale build?)"
          next
        end
        photos = entry['photos']
        photos = photos.select { |ph| ph['city'].to_s == p[:city] } if p[:city]
        p[:site_count] = photos.size
        if p[:site_count] != (p[:disk] || 0)
          errors << "#{p[:label]}: #{p[:disk] || 0} photos on disk but #{p[:site_count]} in the built page (rebuild?)"
        end
        photos.each do |ph|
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
